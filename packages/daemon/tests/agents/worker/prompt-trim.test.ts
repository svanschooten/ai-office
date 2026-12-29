import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WorkerInstance } from '../../../src/agents/worker/instance';
import { DefaultMessageBus } from '@svanschooten/ai-office-core/message-bus';
import { OfficeDatabase } from '../../../src/store/office-database';
import { WorkerStore } from '../../../src/store/worker-store';
import { Scheduler } from '../../../src/runtime/scheduler';
import { CLEARED } from '../../../src/agents/lookup-filter';
import { workerDeps } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  fakeBackend,
  FakeBackend,
  FakeReply,
} from '../../../../../tests/helpers/fake-backend';

/** What a small model keeps in its prompt from step to step. */
describe("a worker's prompt", () => {
  let office: OfficeDatabase;
  let scheduler: Scheduler;
  let backend: FakeBackend;
  let worker: WorkerInstance;

  afterEach(async () => {
    await worker.terminate();
    scheduler.close();
    await office.close();
    await backend.close();
  });

  /** A worker that answers with `replies`, in turn, then with text. */
  const start = async (
    replies: FakeReply[],
    tools: string[],
    root = '.',
    /** More of the worker's config, and of its dependencies. */
    more: { config?: object; deps?: object; position?: object } = {}
  ) => {
    office = new OfficeDatabase(':memory:');
    await office.initializeSchema();
    backend = await fakeBackend();
    backend.reply = () => replies.shift() ?? { text: 'Done.' };
    scheduler = new Scheduler();
    const bus = new DefaultMessageBus();
    worker = new WorkerInstance(
      {
        id: 'w1',
        name: 'Ada',
        position: 'coder',
        root_directory: root,
        backend: 'local',
        model: 'small',
        ...more.config,
      } as any,
      {
        id: 'coder',
        system_prompt: 'You code.',
        tools: { allowed: tools },
        ...more.position,
      } as any,
      new WorkerStore(office, 'w1'),
      workerDeps(bus, { scheduler, models: backend.models, ...more.deps })
    );
    await worker.initialize();
    return bus;
  };

  const sent = (n: number) => backend.requests[n]!.messages;

  it('counts mail as handled without asking for a call every turn', async () => {
    const bus = await start([], []);
    await bus.publish({
      id: 'm1',
      from: 'ceo',
      to: 'worker:w1',
      intent: 'inform',
      subject: 'News',
      markdown: 'The office moves.',
      createdAt: new Date().toISOString(),
    });
    await eventually(() => expect(backend.requests).toHaveLength(1));
    // A call of its own would be a step of about the whole prompt
    expect(sent(0)).toContain(
      'Every message counts as handled when your turn ends'
    );
    expect(sent(0)).not.toContain('Unmarked messages come back');
  });

  it('clears the results of older lookups, keeping the last two', async () => {
    const look = {
      text: '',
      tool: { name: 'read_file', arguments: { path: 'CHANGELOG.md' } },
    };
    const bus = await start([look, look, look], ['read_file']);
    await bus.publish({
      id: 'm1',
      from: 'ceo',
      to: 'worker:w1',
      intent: 'delegate',
      subject: 'Look',
      markdown: 'Look around.',
      createdAt: new Date().toISOString(),
    });
    await eventually(() => expect(backend.requests).toHaveLength(4));
    expect(sent(2)).not.toContain(CLEARED);
    // The call stays in view; only its result is cleared
    expect(sent(3)).toContain('call-1');
    expect(sent(3).split(CLEARED)).toHaveLength(2);
    expect(sent(3)).toContain('call-2');
    expect(sent(3)).toContain('call-3');
  });

  /** A project manager of project p1, which `project` looks up. */
  const manager = (
    project: (id: string) => Promise<object>,
    replies: FakeReply[] = [],
    tools = ['read_file'],
    root = '.'
  ) =>
    // A manager's template allows submit_plan; project_complete comes with
    // the role
    start(replies, [...tools, 'submit_plan'], root, {
      config: { current_project: 'p1', role: 'project_manager' },
      deps: { project },
      position: { role: 'project_manager' },
    });

  const kickOff = (bus: DefaultMessageBus) =>
    bus.publish({
      id: 'm1',
      from: 'ceo',
      to: 'worker:w1',
      intent: 'delegate',
      subject: 'Plan',
      markdown: 'Plan the project.',
      projectId: 'p1',
      createdAt: new Date().toISOString(),
    });

  const inPhase = (status: string) => async (id: string) => ({
    id,
    description: 'Write a haiku.',
    rootDirectory: '.',
    status,
  });

  it('offers a planning project manager the board, but not project_complete', async () => {
    await kickOff(await manager(inPhase('planning')));
    await eventually(() => expect(backend.requests).toHaveLength(1));
    const offered = backend.requests[0]!.tools;
    // It assigns, fixes and drops tasks while it plans
    expect(offered).toEqual(
      expect.arrayContaining([
        'task_create',
        'task_update',
        'task_assign',
        'submit_plan',
      ])
    );
    expect(offered).not.toContain('project_complete');
  });

  it('leaves submit_plan out of an executing project, also while write_file sits out', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-trim-'));
    const a = writeOf('a.md');
    try {
      const bus = await manager(
        inPhase('executing'),
        [a, a, a, a], // the 4th is refused
        ['read_file', 'write_file'],
        root
      );
      await kickOff(bus);
      await eventually(() => expect(backend.requests).toHaveLength(5));
      for (const request of backend.requests) {
        expect(request.tools).toContain('project_complete');
        expect(request.tools).not.toContain('submit_plan');
      }
      expect(backend.requests[3]!.tools).toContain('write_file');
      expect(backend.requests[4]!.tools).not.toContain('write_file');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("offers every tool when the manager's project can't be looked up", async () => {
    await kickOff(
      await manager(async () => {
        throw new Error('database is locked');
      })
    );
    await eventually(() => expect(backend.requests).toHaveLength(1));
    const offered = backend.requests[0]!.tools;
    expect(offered).toContain('submit_plan');
    expect(offered).toContain('project_complete');
  });

  it("carries its project's objective, which a manager has from its kick-off", async () => {
    const project = async (id: string) => ({
      id,
      description: 'Write intervals.js; touching intervals merge.',
      details: 'Use CommonJS.',
      rootDirectory: '.',
      status: 'executing' as const,
    });
    for (const [config, carries] of [
      [{ current_project: 'p1' }, true],
      [{ current_project: 'p1', role: 'project_manager' }, false],
    ] as const) {
      const bus = await start([], [], '.', { config, deps: { project } });
      await bus.publish({
        id: 'm1',
        from: 'ceo',
        to: 'worker:w1',
        intent: 'delegate',
        subject: 'Go',
        markdown: 'Go on.',
        projectId: 'p1',
        createdAt: new Date().toISOString(),
      });
      await eventually(() => expect(backend.requests).toHaveLength(1));
      const prompt = sent(0);
      expect(prompt.includes('touching intervals merge.')).toBe(carries);
      // The CEO's analysis is not passed off as the user's words
      expect(
        prompt.includes("The CEO's breakdown of it:\\nUse CommonJS.")
      ).toBe(carries);
      await worker.terminate();
      scheduler.close();
      await office.close();
      await backend.close();
    }
    // afterEach closes what the last round opened
    await start([], []);
  });

  it('names mail by a short id, and takes it back mistyped', async () => {
    const id = '7bd2f35f-3074-4834-905c-115a096a63ea';
    const bus = await start(
      [
        {
          text: '',
          tool: {
            name: 'mark_handled',
            // As a small model copied it: the tail is off
            arguments: { messageIds: ['7bd2f35f-3074-4834-905c-11a096a63ea'] },
          },
        },
      ],
      []
    );
    await bus.publish({
      id,
      from: 'worker:w2',
      to: 'worker:w1',
      intent: 'inform',
      lane: 'mail',
      subject: 'News',
      markdown: 'The build is green.',
      createdAt: new Date().toISOString(),
    });
    await eventually(() => expect(backend.requests).toHaveLength(2));
    expect(sent(0)).toContain('Message ID: 7bd2f35f\\n');
    expect(sent(0)).not.toContain(id);
    // The guidance is in the system prompt, not repeated with each digest
    expect(sent(0)).toContain('How you work');
    // Later turns keep the answer, not the tool results (ADR-026)
    expect(sent(0)).toContain(
      'End each turn with one or two sentences on what you decided and why.'
    );
    expect(sent(1)).toContain('\\"handled\\":[\\"7bd2f35f\\"]');
    await eventually(async () =>
      expect((await office.messages.get(id))?.status).toBe('completed')
    );
  });
  it("answers the turn's message when an older one shares its short id", async () => {
    const id = '7bd2f35f-3074-4834-905c-115a096a63ea';
    const bus = await start(
      [
        {
          text: '',
          tool: {
            name: 'respond',
            arguments: { messageId: '7bd2f35f', response: 'Thanks, noted.' },
          },
        },
      ],
      []
    );
    await office.messages.insert({
      id: '7bd2f35f-0000-4000-8000-000000000000',
      from: 'worker:w3',
      to: 'worker:w1',
      intent: 'inform',
      lane: 'mail',
      subject: 'Old',
      markdown: 'Long ago.',
      createdAt: new Date(0).toISOString(),
    });
    await office.messages.setStatus(
      '7bd2f35f-0000-4000-8000-000000000000',
      'completed'
    );
    await bus.publish({
      id,
      from: 'worker:w2',
      to: 'worker:w1',
      intent: 'inform',
      lane: 'mail',
      subject: 'Question',
      markdown: 'Is the build green?',
      createdAt: new Date().toISOString(),
    });
    await eventually(() => expect(backend.requests).toHaveLength(2));
    expect(sent(1)).toContain('Response sent successfully');
  });

  it('pauses write_file a step after a refused rewrite, and stops it after two', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-trim-'));
    const write = (file: string) => ({
      text: '',
      tool: {
        name: 'write_file',
        arguments: { path: file, content: 'An office hums.' },
      },
    });
    const read = {
      text: '',
      tool: { name: 'read_file', arguments: { path: 'a.md' } },
    };
    try {
      const bus = await start(
        [
          write('a.md'),
          write('a.md'),
          write('a.md'),
          write('a.md'), // refused
          read,
          write('b.md'), // another file is fine
          write('a.md'), // refused again
          read,
        ],
        ['read_file', 'write_file'],
        root
      );
      await bus.publish({
        id: 'm1',
        from: 'ceo',
        to: 'worker:w1',
        intent: 'delegate',
        subject: 'Write',
        markdown: 'Write two files.',
        createdAt: new Date().toISOString(),
      });
      await eventually(() => expect(backend.requests).toHaveLength(9));
      const offers = (n: number) =>
        backend.requests[n]!.tools.includes('write_file');
      expect(sent(4)).toContain('You already wrote a.md 3 times');
      expect(sent(4)).toContain('You can still write other files.');
      expect(sent(7)).toContain('write_file is off for the rest of this turn.');
      expect([3, 4, 5, 6, 7, 8].map(offers)).toEqual([
        true,
        false, // the step after the refusal
        true,
        true,
        false, // after the second refusal, for the rest of the turn
        false,
      ]);
      expect(fs.readFileSync(path.join(root, 'b.md'), 'utf8')).toBe(
        'An office hums.'
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  /** A write of `file`, as the model calls it. */
  const writeOf = (file: string) => ({
    text: '',
    tool: {
      name: 'write_file',
      arguments: { path: file, content: 'An office hums.' },
    },
  });

  const delegate = (bus: DefaultMessageBus, id: string) =>
    bus.publish({
      id,
      from: 'ceo',
      to: 'worker:w1',
      intent: 'delegate',
      subject: 'Write',
      markdown: 'Write a haiku.',
      createdAt: new Date().toISOString(),
    });

  it('sends a local backend the tool schemas as they were written', async () => {
    const bus = await start([], ['write_file']);
    await delegate(bus, 'm1');
    await eventually(() => expect(backend.requests).toHaveLength(1));
    const schema = backend.requests[0]!.schemas['write_file'] as any;
    // An optional field stays optional, not nullable and required
    expect(schema.required).toEqual(['path', 'content']);
    expect(schema.properties.mode).toMatchObject({
      type: 'string',
      enum: ['replace', 'append'],
    });
    expect(JSON.stringify(schema)).not.toContain('x-optional');
  });

  // Without the strict rewrite the schema doesn't allow null; Mastra drops it
  it('takes a null for an optional field on a local backend', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-trim-'));
    try {
      const bus = await start(
        [
          {
            text: '',
            tool: {
              name: 'write_file',
              arguments: {
                path: 'a.md',
                content: 'An office hums.',
                mode: null,
              },
            },
          },
        ],
        ['write_file'],
        root
      );
      await delegate(bus, 'm1');
      await eventually(() => expect(backend.requests).toHaveLength(2));
      expect(fs.readFileSync(path.join(root, 'a.md'), 'utf8')).toBe(
        'An office hums.'
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('goes on when the model calls write_file while it sits out', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-trim-'));
    const a = writeOf('a.md');
    try {
      const bus = await start(
        [a, a, a, a, a], // the 4th is refused, the 5th finds no write_file
        ['read_file', 'write_file'],
        root
      );
      await delegate(bus, 'm1');
      await eventually(() => expect(backend.requests).toHaveLength(6));
      expect(backend.requests[4]!.tools).not.toContain('write_file');
      expect(sent(5)).toContain('Tool \\"write_file\\" not found');
      // A call of the missing tool isn't a refusal: the pause is over
      expect(backend.requests[5]!.tools).toContain('write_file');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('offers write_file again in the next turn', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-trim-'));
    const a = writeOf('a.md');
    const read = {
      text: '',
      tool: { name: 'read_file', arguments: { path: 'a.md' } },
    };
    try {
      const bus = await start(
        [a, a, a, a, read, a], // refused twice: off for the turn
        ['read_file', 'write_file'],
        root
      );
      await delegate(bus, 'm1');
      await eventually(() => expect(backend.requests).toHaveLength(7));
      expect(backend.requests[6]!.tools).not.toContain('write_file');
      await delegate(bus, 'm2');
      await eventually(() => expect(backend.requests).toHaveLength(8));
      expect(backend.requests[7]!.tools).toContain('write_file');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('asks once for a call the answer claims but did not make', async () => {
    const bus = await start(
      [
        { text: 'Saved.\n\n(Done in this turn: write_file(path: a.md).)' },
        { text: '(Done in this turn: write_file(path: a.md).)' },
      ],
      ['read_file', 'write_file']
    );
    await delegate(bus, 'm1');
    await eventually(() => expect(backend.requests).toHaveLength(2));
    expect(sent(1)).toContain(
      'Your answer says you called write_file, but it did not run in this turn'
    );
    // The copied record is taken out of the answer the model sees again
    expect(sent(1)).toContain('Saved.');
    expect(sent(1)).not.toContain('Done in this turn');
    // Once: claimed again, the turn ends
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(backend.requests).toHaveLength(2);
  });

  it('asks once for a call that was lost inside another', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-trim-'));
    const end = '</parameter>\n</function>\n</tool_call>\n<tool_call>\n';
    try {
      const bus = await start(
        [
          {
            text: '',
            tool: {
              name: 'write_file',
              arguments: {
                path: 'a.md',
                content: `Hello${end}<function=write_file>\n<parameter=path>\nb.md`,
              },
            },
          },
          { text: 'Both are written.' },
          { text: 'I leave b.md out.' },
        ],
        ['read_file', 'write_file'],
        root
      );
      await delegate(bus, 'm1');
      await eventually(() => expect(backend.requests).toHaveLength(3));
      expect(fs.readFileSync(path.join(root, 'a.md'), 'utf8')).toBe('Hello');
      expect(sent(2)).toContain(
        'You wrote a call of write_file inside the arguments of another call, so it did not run.'
      );
      await new Promise(resolve => setTimeout(resolve, 300));
      expect(backend.requests).toHaveLength(3);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps the answer it asked about when the retry says nothing', async () => {
    const bus = await start(
      [{ text: 'Check write_file(path: a.md) for the notes.' }, { text: '' }],
      ['read_file', 'write_file']
    );
    await delegate(bus, 'm1');
    await eventually(async () =>
      expect(
        (await office.conversations.history('w1', 0, 10)).at(-1)?.content
      ).toBe('Check write_file(path: a.md) for the notes.')
    );
    expect(backend.requests).toHaveLength(2);
  });

  it('reminds a manager once to decide on a submission it read', async () => {
    const bus = await start(
      [{ text: 'The haiku looks fine.' }, { text: 'Still thinking.' }],
      [],
      '.',
      {
        config: { current_project: 'p1' },
        deps: {
          board: { list: async () => [{ id: 'T1', status: 'review' }] },
        },
      }
    );
    await bus.publish({
      id: 'sub-1',
      from: 'worker:w2',
      to: 'worker:w1',
      intent: 'inform',
      lane: 'mail',
      subject: 'Task T1 submitted: Haiku',
      markdown: 'Task T1 is ready for review.',
      metadata: { taskId: 'T1' },
      createdAt: new Date().toISOString(),
    });
    await eventually(() => expect(backend.requests).toHaveLength(2));
    expect(sent(1)).toContain('Decide now, before your turn ends.');
    expect(sent(1)).toContain('T1 still waits in review: accept it');
    // Once: the turn then ends, and the submission comes back later
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(backend.requests).toHaveLength(2);
  });
});
