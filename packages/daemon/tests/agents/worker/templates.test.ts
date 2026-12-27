/** Workers and their templates: variable defaults, pinning and reload. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  liveSettingsOf,
  WorkerSpawner,
} from '../../../src/agents/worker/spawner';
import type { WorkerInstance } from '../../../src/agents/worker/instance';
import { DefaultMessageBus } from '@svanschooten/ai-office-core/message-bus';
import { OfficeDatabase } from '../../../src/store/office-database';
import { Scheduler } from '../../../src/runtime/scheduler';
import { EventBus } from '../../../src/runtime/event-bus';
import { StaticPositionCatalog } from '@svanschooten/ai-office-core/config/positions';
import { loadPositionConfig } from '@svanschooten/ai-office-core/config/loader';
import {
  BackendError,
  UnprocessableError,
} from '@svanschooten/ai-office-core/errors';
import { GlobalConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import {
  parsePlaybook,
  playbookVersion,
  type Playbook,
} from '@svanschooten/ai-office-core/config/playbooks';
import { ValidationError } from '@svanschooten/ai-office-core/errors';
import type { PlaybookCatalog } from '../../../src/agents/worker/playbook-pins';
import { stubEmbedder } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  FakeBackend,
  fakeBackend,
} from '../../../../../tests/helpers/fake-backend';

const position = (prompt: string) =>
  ({
    id: 'poet',
    name: 'Poet',
    system_prompt: prompt,
    variables: [
      { name: 'style', default: 'haiku' },
      { name: 'mood', default: 'calm' },
    ],
    tools: { allowed: [] },
  }) as any;

describe('worker templates', () => {
  let database: OfficeDatabase;
  let backend: FakeBackend;
  let scheduler: Scheduler;
  let bus: DefaultMessageBus;
  let root: string;
  const workers: WorkerInstance[] = [];

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-poet-'));
    database = new OfficeDatabase(':memory:');
    await database.initializeSchema();
    backend = await fakeBackend();
    scheduler = new Scheduler();
    bus = new DefaultMessageBus();
  });

  afterEach(async () => {
    for (const w of workers.splice(0)) await w.terminate();
    shelf.clear();
    scheduler.close();
    await database.close();
    await backend.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** The office's playbooks; tests change them. */
  const shelf = new Map<string, Playbook>();
  const catalog: PlaybookCatalog = {
    find: id => {
      const config = shelf.get(id);
      return config === undefined
        ? undefined
        : { config, version: playbookVersion(config) };
    },
  };

  const spawner = (variableDefaults = {}) =>
    new WorkerSpawner(
      GlobalConfigSchema.parse({
        default_position_variables: variableDefaults,
      }),
      {
        store: database,
        messageBus: bus,
        models: backend.models,
        embeddings: stubEmbedder(),
        events: new EventBus(database.events),
        scheduler,
        playbooks: catalog,
      }
    );

  const hire = async (config: any, variableDefaults = {}) => {
    const worker = await spawner(variableDefaults).spawn('Ada', config, {
      rootDirectory: root,
      projectId: 'p1',
      backend: 'fake',
      model: 'm1',
    });
    workers.push(worker);
    return worker;
  };

  /** Give the worker something to do; returns the system prompt it used. */
  const promptOf = async (worker: WorkerInstance, id: string) => {
    await bus.publish({
      id,
      from: 'ceo',
      to: worker.address,
      intent: 'delegate',
      subject: id,
      markdown: `work on ${id}`,
      createdAt: new Date().toISOString(),
    });
    await eventually(async () =>
      expect((await database.messages.get(id))?.status).toBe('completed')
    );
    const request = backend.requests.find(r =>
      r.messages.includes(`work on ${id}`)
    )!;
    return (JSON.parse(request.messages) as { content: string }[])[0]!.content;
  };

  const PROMPT =
    'You are a poet who writes {{style}} in a {{mood}} mood, every single day.';

  it('renders variable defaults, then the configured values', async () => {
    const worker = await hire(position(PROMPT), { poet: { mood: 'wild' } });

    expect(await promptOf(worker, 'm1')).toContain(
      'writes haiku in a wild mood'
    );
  });

  it('gives the shipped coder its default specialization', async () => {
    const coder = loadPositionConfig(
      path.join(process.cwd(), 'packages/core/positions', 'coder.yaml')
    );
    const shipped = path.join(process.cwd(), 'packages/core/playbooks');
    for (const id of coder.playbooks ?? []) {
      const source = fs.readFileSync(path.join(shipped, `${id}.md`), 'utf8');
      shelf.set(id, parsePlaybook(source).config);
    }
    const worker = await hire(coder);

    const prompt = await promptOf(worker, 'm1');
    expect(prompt).toContain('general');
    expect(prompt).not.toContain('{{');
    expect(prompt).toContain('- write-tests: ');
    expect(prompt).toContain('- small-commits: ');
  });

  it('keeps the hired version until reloaded, also across restarts', async () => {
    const worker = await hire(position(PROMPT));
    const hired = worker.getConfig().template_version!;
    await worker.waitForQueue();
    scheduler.close();
    scheduler = new Scheduler();
    workers.splice(0);

    // The template changed since: the recovered worker doesn't
    const changed = position(PROMPT.replace('poet who', 'bard who'));
    const [recovered] = await spawner().recoverWorkers(
      new StaticPositionCatalog([changed])
    );
    workers.push(recovered!);
    expect(recovered!.getConfig().template_version).toBe(hired);
    expect(await promptOf(recovered!, 'm1')).toContain('poet who');

    await recovered!.reload(changed, 'next');

    expect(await promptOf(recovered!, 'm2')).toContain('bard who');
    const record = await database.workers.get(recovered!.getConfig().id);
    expect(record?.config.template_version).toBe('next');
  });

  it('keeps working from its version when a reload can not be applied', async () => {
    const notices: string[] = [];
    const texts: string[] = [];
    bus.register('user', async m => {
      notices.push(m.subject);
      texts.push(m.markdown);
    });
    const worker = await hire(position(PROMPT));
    const hired = worker.getConfig().template_version!;
    const changed = position(PROMPT.replace('poet who', 'bard who'));
    await worker.reload(changed, 'next');
    const build = (worker as any).buildAgent.bind(worker);
    let calls = 0;
    (worker as any).buildAgent = (...args: unknown[]) =>
      ++calls === 1 ? Promise.reject(new Error('no model')) : build(...args);

    // The turn runs, with the version that worked
    expect(await promptOf(worker, 'm1')).toContain('poet who');
    expect(worker.getConfig().template_version).toBe(hired);
    const record = await database.workers.get(worker.getConfig().id);
    expect(record?.config.template_version).toBe(hired);
    expect(notices).toContain('Reload of Ada failed');
    expect(texts.join()).toContain('```text\nno model\n```');
  });

  it('builds its tools again when the message templates change', async () => {
    const worker = await hire(position(PROMPT));
    const builtin = (worker as any).messageTemplates;
    const templates = {
      revision: 1,
      fields: builtin.fields.bind(builtin),
      render: builtin.render.bind(builtin),
    };
    (worker as any).messageTemplates = templates;
    const build = (worker as any).buildAgent.bind(worker);
    let builds = 0;
    (worker as any).buildAgent = (...args: unknown[]) => {
      builds++;
      return build(...args);
    };

    await promptOf(worker, 'm1');
    expect(builds).toBe(1);
    await promptOf(worker, 'm2');
    expect(builds).toBe(1);
    templates.revision = 2;
    await promptOf(worker, 'm3');
    expect(builds).toBe(2);
  });

  it('moves to another model after the turn it is in, and keeps it', async () => {
    const worker = await hire(position(PROMPT));
    expect(worker.modelId).toBe('m1');

    let finish!: () => void;
    const turn = worker.withPermit(
      undefined,
      () => new Promise<void>(resolve => (finish = resolve))
    );
    await worker.moveTo('fake', 'm2');
    // The running turn keeps the model it started with
    expect(worker.modelId).toBe('m1');
    finish();
    await turn;
    expect(worker.modelId).toBe('m2');

    const record = await database.workers.get(worker.getConfig().id);
    expect(record?.config).toMatchObject({ backend: 'fake', model: 'm2' });
    await promptOf(worker, 'after');
    expect(backend.requests.at(-1)?.model).toBe('m2');
  });

  it('refuses a move to a backend it could not call, and changes nothing', async () => {
    const worker = await hire(position(PROMPT));
    const models = (worker as any).models;
    (worker as any).models = (backendId: string, id: string) => {
      if (backendId === 'broken') {
        throw new BackendError(backendId, 'API key is required');
      }
      return models(backendId, id);
    };

    await expect(worker.moveTo('broken', 'm2')).rejects.toBeInstanceOf(
      UnprocessableError
    );

    expect(worker.getConfig()).toMatchObject({ backend: 'fake', model: 'm1' });
    expect(worker.modelId).toBe('m1');
    const record = await database.workers.get(worker.getConfig().id);
    expect(record?.config).toMatchObject({ backend: 'fake', model: 'm1' });
  });

  it('resumes after a move when its old backend had paused it', async () => {
    const worker = await hire(position(PROMPT));
    await worker.setBackendFault(true);
    const id = worker.getConfig().id;
    expect(await database.workers.get(id)).toMatchObject({
      status: 'paused',
      waitReason: 'backend',
    });

    await worker.moveTo('fake', 'm2');

    expect((await database.workers.get(id))?.status).not.toBe('paused');
    await promptOf(worker, 'after');
    expect(backend.requests.at(-1)?.model).toBe('m2');
  });

  it('follows changed office settings from its next turn', async () => {
    const worker = await hire(position(PROMPT), { poet: { mood: 'wild' } });
    expect(await promptOf(worker, 'm1')).toContain('in a wild mood');

    worker.applySettings(
      liveSettingsOf(
        GlobalConfigSchema.parse({
          default_position_variables: { poet: { mood: 'quiet' } },
          turns: { max_attempts: 2 },
        })
      )
    );

    expect((worker as any).runner.options.maxAttempts).toBe(2);
    expect(await promptOf(worker, 'm2')).toContain('in a quiet mood');
  });

  it('builds again at a later turn when following new settings fails', async () => {
    const worker = await hire(position(PROMPT), { poet: { mood: 'wild' } });
    expect(await promptOf(worker, 'm1')).toContain('in a wild mood');
    const build = (worker as any).buildAgent.bind(worker);
    let calls = 0;
    (worker as any).buildAgent = (...args: unknown[]) =>
      ++calls === 1 ? Promise.reject(new Error('no model')) : build(...args);

    worker.applySettings(
      liveSettingsOf(
        GlobalConfigSchema.parse({
          default_position_variables: { poet: { mood: 'quiet' } },
        })
      )
    );

    // The failed build keeps the old prompt for one turn, then tries again
    expect(await promptOf(worker, 'm2')).toContain('in a wild mood');
    expect(await promptOf(worker, 'm3')).toContain('in a quiet mood');
    expect(calls).toBe(2);
  });

  it('refuses a reload that changes the role', async () => {
    const worker = await hire(position(PROMPT));

    await expect(
      worker.reload({ ...position(PROMPT), role: 'project_manager' }, 'next')
    ).rejects.toThrow(/role/);
  });

  describe('playbooks (ADR-023)', () => {
    const tests: Playbook = {
      id: 'write-tests',
      title: 'Writing tests',
      when: 'Before you change code that has tests',
      body: 'Write the test first.',
    };
    const withPlaybooks = () => ({
      ...position(PROMPT),
      playbooks: ['write-tests'],
    });
    const lastTools = () => backend.requests.at(-1)!.tools;

    it('lists them in the prompt and gives read_playbook', async () => {
      shelf.set('write-tests', tests);
      const worker = await hire(withPlaybooks());

      const prompt = await promptOf(worker, 'm1');
      expect(prompt).toContain(
        '- write-tests: Before you change code that has tests'
      );
      expect(lastTools()).toContain('read_playbook');
      const pinned = worker.getConfig().playbook_versions!;
      expect(pinned).toEqual({ 'write-tests': playbookVersion(tests) });
      expect(
        await database.playbookVersions.get(pinned['write-tests']!)
      ).toEqual(tests);
    });

    it('gives neither to a position without playbooks', async () => {
      const worker = await hire(position(PROMPT));
      expect(await promptOf(worker, 'm1')).not.toContain('Playbooks:');
      expect(lastTools()).not.toContain('read_playbook');
      expect(worker.getConfig().playbook_versions).toEqual({});
    });

    it('refuses to hire for a playbook the office lacks', async () => {
      await expect(hire(withPlaybooks())).rejects.toThrow(ValidationError);
      await expect(hire(withPlaybooks())).rejects.toThrow(
        'No playbook write-tests'
      );
    });

    it('keeps the hired version across restarts, until reloaded', async () => {
      shelf.set('write-tests', tests);
      const worker = await hire(withPlaybooks());
      await worker.waitForQueue();
      scheduler.close();
      scheduler = new Scheduler();
      workers.splice(0);

      const changed = { ...tests, when: 'Whenever you touch code' };
      shelf.set('write-tests', changed);
      const [recovered] = await spawner().recoverWorkers(
        new StaticPositionCatalog([withPlaybooks()])
      );
      workers.push(recovered!);
      expect(await promptOf(recovered!, 'm1')).toContain(tests.when);

      const next = { 'write-tests': playbookVersion(changed) };
      await database.playbookVersions.save(next['write-tests'], changed);
      await recovered!.reload(
        withPlaybooks(),
        recovered!.getConfig().template_version!,
        next
      );
      expect(await promptOf(recovered!, 'm2')).toContain(changed.when);
      const record = await database.workers.get(recovered!.getConfig().id);
      expect(record?.config.playbook_versions).toEqual(next);
    });

    it('keeps its playbook versions when a reload can not be applied', async () => {
      shelf.set('write-tests', tests);
      const worker = await hire(withPlaybooks());
      const hired = worker.getConfig().playbook_versions;
      const changed = { ...tests, when: 'Whenever you touch code' };
      const next = { 'write-tests': playbookVersion(changed) };
      await database.playbookVersions.save(next['write-tests'], changed);
      await worker.reload(withPlaybooks(), 'next', next);
      const build = (worker as any).buildAgent.bind(worker);
      let calls = 0;
      (worker as any).buildAgent = (...args: unknown[]) =>
        ++calls === 1 ? Promise.reject(new Error('no model')) : build(...args);

      expect(await promptOf(worker, 'm1')).toContain(tests.when);
      expect(worker.getConfig().playbook_versions).toEqual(hired);
      const record = await database.workers.get(worker.getConfig().id);
      expect(record?.config.playbook_versions).toEqual(hired);
    });

    it('leaves out a listed playbook it has no version of', async () => {
      shelf.set('constructor', { ...tests, id: 'constructor' });
      shelf.set('write-tests', tests);
      const worker = await hire({
        ...position(PROMPT),
        playbooks: ['write-tests'],
      });
      // Listed by a newer template, but never pinned
      await worker.reload(
        { ...position(PROMPT), playbooks: ['write-tests', 'constructor'] },
        'next'
      );
      const prompt = await promptOf(worker, 'm1');
      expect(prompt).toContain('- write-tests:');
      expect(prompt).not.toContain('- constructor:');
    });

    it('pins a worker hired before playbooks to the current ones', async () => {
      shelf.set('write-tests', tests);
      const worker = await hire(position(PROMPT));
      const id = worker.getConfig().id;
      await worker.waitForQueue();
      scheduler.close();
      scheduler = new Scheduler();
      workers.splice(0);
      // As stored before playbooks existed
      const record = (await database.workers.get(id))!;
      const { playbook_versions: _, ...old } = record.config;
      await database.workers.saveConfig(
        { ...old, template_version: undefined },
        record.status
      );

      const [recovered] = await spawner().recoverWorkers(
        new StaticPositionCatalog([withPlaybooks()])
      );
      workers.push(recovered!);
      expect(recovered!.getConfig().playbook_versions).toEqual({
        'write-tests': playbookVersion(tests),
      });
      expect(await promptOf(recovered!, 'm1')).toContain(tests.when);
    });
  });
});
