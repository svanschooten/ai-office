/**
 * A whole office with a fake model backend: analyse, approve, plan, execute
 * and complete, and what happens to a project that loses its manager.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import type { DeadMessageCause } from '@svanschooten/ai-office-core/events';
import { createOffice, OfficeApp } from '../../../src/composition';
import { OfficeDatabase } from '../../../src/store/office-database';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { stubEmbedder } from '../../../../../tests/helpers/office';
import { officeHeaders } from '../../../../../tests/helpers/auth';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  FakeBackend,
  FakeReply,
  FakeRequest,
  fakeBackend,
  planFirst,
} from '../../../../../tests/helpers/fake-backend';
import { officeFrom08 } from '../../../../../tests/helpers/office-08';

const tool = (name: string, args: unknown): FakeReply => ({
  text: '',
  tool: { name, arguments: args },
});

const ANALYSIS = {
  formal_name: 'Site',
  details: 'A small site',
  subprojects: [],
  team_composition: [{ position_id: 'coder', count: 1, reason: 'code' }],
  complexity_estimate: 'low',
};

describe('a team led by a project manager', { timeout: 20_000 }, () => {
  let home: string;
  let backend: FakeBackend;
  let app: OfficeApp;
  /** What each model call answered, by a marker in its latest input. */
  let script: [RegExp, FakeReply][];

  /** The latest thing said to the model: a user message or a tool result. */
  const latest = (request: FakeRequest): string => {
    const messages = JSON.parse(request.messages) as {
      role: string;
      content: unknown;
    }[];
    return JSON.stringify(messages.at(-1));
  };

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-pm-'));
    fs.rmSync(home, { recursive: true });
    officeFrom08(home);
    const config = loadOfficeConfig({ home, env: {} });
    backend = await fakeBackend();
    script = [];
    backend.reply = planFirst(request => {
      if (request.messages.includes('Available positions you can use')) {
        return { text: JSON.stringify(ANALYSIS) };
      }
      const said = latest(request);
      const index = script.findIndex(([marker]) => marker.test(said));
      if (index === -1) return { text: 'noted' };
      return script.splice(index, 1)[0]![1];
    });
    app = createOffice(
      {
        ...config,
        server: { ...config.server, port: 0 },
      },
      {
        database: new OfficeDatabase(':memory:'),
        embeddings: stubEmbedder(),
        execution: new ExecutionService({ runner: 'disabled' } as any),
        models: backend.models,
      }
    );
    await app.start();
  });

  afterEach(async () => {
    await app.stop();
    await backend.close();
    for (const dir of [home, `${home}-site`]) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  const submit = async () => {
    // Beside the office's home: a project may not be inside it
    const root = `${home}-site`;
    fs.mkdirSync(root, { recursive: true });
    const { projectId } = await app.ceo.projects.submitProject({
      description: 'Build a site',
      rootDirectory: root,
    });
    await eventually(() => status(projectId, 'proposed'));
    return projectId;
  };
  const status = (id: string, expected: string) =>
    expect(app.office.getProject(id)?.status).toBe(expected);
  const workers = () => Array.from(app.office.getActiveWorkers().values());
  const byPosition = (id: string) =>
    workers().find(w => w.getPosition().id === id)!;
  const inbox = async () => (await app.ceo.inbox.listInbox()).map(i => i.text);

  it('analyses, plans, executes and completes without a timer', async () => {
    const projectId = await submit();
    script.push(
      [
        /Plan the project now/,
        tool('submit_plan', { planSummary: 'One page' }),
      ],
      [
        /EXECUTION phase/,
        tool('ask_worker', { workerId: 'coder', message: 'WRITE-PAGE' }),
      ],
      [
        /WRITE-PAGE/,
        tool('write_file', { path: 'index.html', content: '<p>hi</p>' }),
      ],
      [/"\{\\"success\\":true\}"/, { text: 'The page is written' }],
      [
        /The page is written/,
        tool('task_create', {
          title: 'Write the page',
          description: 'index.html',
          definition_of_done: 'The page exists',
        }),
      ],
      [
        /T1 \[(todo|ready)\]/,
        tool('task_update', { task_id: 'T1', status: 'done' }),
      ],
      [/T1 \[done\]/, tool('project_complete', { summary: 'The page is up' })]
    );

    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await eventually(() => status(projectId, 'awaiting_plan_approval'));
    await app.ceo.projects.approveProjectPlan(projectId);
    await eventually(() => status(projectId, 'completed'));

    expect(
      fs.readFileSync(path.join(`${home}-site`, 'index.html'), 'utf8')
    ).toBe('<p>hi</p>');
    await eventually(async () =>
      expect(await inbox()).toEqual(
        expect.arrayContaining([expect.stringContaining('The page is up')])
      )
    );
    // Only the lead was briefed
    const kickoffs = (
      await app.office
        .getDatabase()
        .messages.mailbox(byPosition('coder').address)
    ).filter(m => m.from === 'ceo');
    expect(kickoffs).toEqual([]);
  });

  it('does not complete a project with nothing done on the board', async () => {
    const projectId = await submit();
    script.push([
      /Plan the project now/,
      tool('submit_plan', { planSummary: 'One page' }),
    ]);
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await eventually(() => status(projectId, 'awaiting_plan_approval'));
    script.push(
      [/EXECUTION phase/, tool('project_complete', { summary: 'Nothing' })],
      [/No task on the board is done/, { text: 'understood' }]
    );

    await app.ceo.projects.approveProjectPlan(projectId);
    await eventually(() =>
      expect(
        backend.requests.some(r =>
          r.messages.includes('No task on the board is done')
        )
      ).toBe(true)
    );
    status(projectId, 'executing');
  });

  it('runs the work over the task board', async () => {
    const projectId = await submit();
    script.push([
      /Plan the project now/,
      tool('submit_plan', { planSummary: 'One page' }),
    ]);
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await eventually(() => status(projectId, 'awaiting_plan_approval'));
    // Only now is the worker's name known
    const coder = byPosition('coder').getConfig();
    script.push(
      [
        /EXECUTION phase/,
        tool('task_create', {
          title: 'Write the page',
          description: 'index.html',
          definition_of_done: 'The page exists',
          owner: coder.name,
        }),
      ],
      [/You are assigned task T1/, tool('task_start', { task_id: 'T1' })],
      [
        /T1 \[in_progress\]/,
        tool('task_submit', { task_id: 'T1', summary: 'Written' }),
      ],
      [/Task T1 submitted/, tool('project_complete', { summary: 'Too early' })],
      [
        /Not every task is done/,
        tool('task_update', { task_id: 'T1', status: 'done' }),
      ],
      [/T1 \[done\]/, tool('project_complete', { summary: 'The page is up' })]
    );

    await app.ceo.projects.approveProjectPlan(projectId);
    await eventually(() => status(projectId, 'completed'));

    const server = (app.api as any).server;
    if (!server.listening) {
      await new Promise(r => server.once('listening', r));
    }
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/v1/projects/${projectId}/tasks`,
      { headers: officeHeaders(home) }
    );
    expect(await response.json()).toMatchObject({
      items: [{ id: 'T1', status: 'done', owner: coder.id, note: 'Written' }],
    });
    // What a real office holds fits the schemas it is shown with
    const read = async (route: string) => {
      const answer = await fetch(
        `http://127.0.0.1:${server.address().port}/api/v1${route}`,
        { headers: { ...officeHeaders(home), accept: 'application/json' } }
      );
      expect([route, answer.status]).toEqual([route, 200]);
      return (await answer.json()) as { items: { id: string }[] };
    };
    for (const route of [
      '/projects',
      `/projects/${projectId}`,
      `/projects/${projectId}/team`,
      `/projects/${projectId}/team-proposal`,
      '/inbox',
      `/messages?project=${projectId}`,
      `/messages/board?project=${projectId}`,
      '/office/status',
      '/office/ceo/queue',
      '/positions',
      '/positions/project-manager',
      '/backends',
      `/usage?project=${projectId}`,
      '/events?types=project.*,task.created',
      '/openapi.json',
      '/office/snapshot',
    ]) {
      await read(route);
    }
    for (const worker of (await read('/workers')).items) {
      await read(`/workers/${worker.id}`);
      await read(`/workers/${worker.id}/queue`);
    }
    const [first] = (await read('/messages?limit=1')).items;
    await read(`/messages/${first!.id}`);

    const text = fs.readFileSync(
      path.join(`${home}-site`, '.ai-office', 'project.md'),
      'utf8'
    );
    expect(text).toContain(`| T1 | done | Write the page | ${coder.name} |`);
  });

  it('tells the manager when a worker gives up on its task', async () => {
    const projectId = await submit();
    script.push([
      /Plan the project now/,
      tool('submit_plan', { planSummary: 'One page' }),
    ]);
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await eventually(() => status(projectId, 'awaiting_plan_approval'));
    script.push(
      [
        /EXECUTION phase/,
        tool('task_create', {
          title: 'Write the page',
          description: 'index.html',
          definition_of_done: 'The page exists',
          owner: byPosition('coder').getConfig().name,
        }),
      ],
      [/You are assigned task T1/, tool('task_start', { task_id: 'T1' })],
      // Refused for good, with no fault of the backend that pauses the worker
      [/T1 \[in_progress\]/, { status: 400, error: 'cannot read this' }],
      [
        /Task T1 is blocked.*cannot read this/,
        tool('task_update', { task_id: 'T1', status: 'cancelled' }),
      ]
    );

    await app.ceo.projects.approveProjectPlan(projectId);
    await eventually(async () =>
      expect(await app.ceo.board.list(projectId)).toMatchObject([
        { id: 'T1', status: 'cancelled' },
      ])
    );
    expect(script).toEqual([]);
    status(projectId, 'executing');
  });

  it('has the manager read what a task wrote before accepting it', async () => {
    const projectId = await submit();
    script.push([
      /Plan the project now/,
      tool('submit_plan', { planSummary: 'One page' }),
    ]);
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await eventually(() => status(projectId, 'awaiting_plan_approval'));
    const coder = byPosition('coder').getConfig();
    script.push(
      [
        /EXECUTION phase/,
        tool('task_create', {
          title: 'Write the page',
          description: 'index.html',
          definition_of_done: 'The page exists',
          owner: coder.name,
        }),
      ],
      [/You are assigned task T1/, tool('task_start', { task_id: 'T1' })],
      [
        /T1 \[in_progress\]/,
        tool('write_file', { path: 'index.html', content: '<h1>Hi</h1>' }),
      ],
      [
        /\{\\"success\\":true\}/,
        tool('task_submit', { task_id: 'T1', summary: 'Up' }),
      ],
      [
        /Files written for this task: index.html/,
        tool('task_update', { task_id: 'T1', status: 'done' }),
      ],
      [
        /Check the work before you accept it/,
        tool('read_file', { path: 'index.html' }),
      ],
      [/<h1>Hi<\/h1>/, tool('task_update', { task_id: 'T1', status: 'done' })],
      [/T1 \[done\]/, tool('project_complete', { summary: 'The page is up' })]
    );

    await app.ceo.projects.approveProjectPlan(projectId);
    await eventually(() => status(projectId, 'completed'));
    // Every step of the script was taken: the refusal, the read, the accept
    expect(script).toEqual([]);
  });

  it('tells the manager when a task can no longer be sent back', async () => {
    const projectId = await submit();
    script.push([
      /Plan the project now/,
      tool('submit_plan', { planSummary: 'One page' }),
    ]);
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await eventually(() => status(projectId, 'awaiting_plan_approval'));
    const coder = byPosition('coder').getConfig();
    script.push(
      [
        /EXECUTION phase/,
        tool('task_create', {
          title: 'Write the page',
          description: 'index.html',
          definition_of_done: 'The page exists',
          owner: coder.name,
        }),
      ],
      [/You are assigned task T1/, tool('task_start', { task_id: 'T1' })],
      [
        /T1 \[in_progress\]/,
        tool('write_file', { path: 'index.html', content: '<h1>Hi</h1>' }),
      ],
      [
        /\{\\"success\\":true\}/,
        tool('task_submit', { task_id: 'T1', summary: 'Up' }),
      ],
      [
        /Files written for this task/,
        tool('read_file', { path: 'index.html' }),
      ],
      [
        /<h1>Hi<\/h1>/,
        tool('task_update', {
          task_id: 'T1',
          status: 'ready',
          note: 'Add a title',
        }),
      ],
      // The hand-out, not the manager's own tool result
      [
        /Note: Add a title[\s\S]*Call task_start/,
        tool('task_start', { task_id: 'T1' }),
      ],
      [
        /T1 \[in_progress\]/,
        tool('write_file', {
          path: 'index.html',
          content: '<title>Hi</title><h1>Hi</h1>',
        }),
      ],
      [
        /Replaced the existing index.html/,
        tool('task_submit', { task_id: 'T1', summary: 'Titled' }),
      ],
      [
        /sent back before and can't be again/,
        tool('read_file', { path: 'index.html' }),
      ],
      [
        /<title>Hi<\/title>/,
        tool('task_update', { task_id: 'T1', status: 'done' }),
      ],
      [/T1 \[done\]/, tool('project_complete', { summary: 'The page is up' })]
    );

    await app.ceo.projects.approveProjectPlan(projectId);
    await eventually(() => status(projectId, 'completed'));
    expect(script).toEqual([]);
  });

  it('gives a manager a submission again until it decides on the task', async () => {
    const projectId = await submit();
    script.push([
      /Plan the project now/,
      tool('submit_plan', { planSummary: 'One page' }),
    ]);
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await eventually(() => status(projectId, 'awaiting_plan_approval'));
    const coder = byPosition('coder').getConfig();
    script.push(
      [
        /EXECUTION phase/,
        tool('task_create', {
          title: 'Write the page',
          description: 'index.html',
          definition_of_done: 'The page exists',
          owner: coder.name,
        }),
      ],
      [/You are assigned task T1/, tool('task_start', { task_id: 'T1' })],
      [
        /T1 \[in_progress\]/,
        tool('write_file', { path: 'index.html', content: '<h1>Hi</h1>' }),
      ],
      [
        /\{\\"success\\":true\}/,
        tool('task_submit', { task_id: 'T1', summary: 'Up' }),
      ],
      // Answered, but not decided: the turn ends
      [/Task T1 submitted/, { text: 'Thanks, looks good.' }],
      [/Task T1 submitted/, tool('read_file', { path: 'index.html' })],
      [/<h1>Hi<\/h1>/, tool('task_update', { task_id: 'T1', status: 'done' })],
      [/T1 \[done\]/, tool('project_complete', { summary: 'The page is up' })]
    );

    await app.ceo.projects.approveProjectPlan(projectId);
    await eventually(() => status(projectId, 'completed'));
    expect(script).toEqual([]);
  });

  describe('a lead that plans and does not submit the plan', () => {
    const REMINDER = /saying so doesn't submit it/;
    const plan = async (...then: typeof script) => {
      const projectId = await submit();
      script.push(...then);
      await app.ceo.hiring.approveTeam(`team-${projectId}`);
      return projectId;
    };

    it('is reminded in the same turn', async () => {
      const projectId = await plan(
        [/Plan the project now/, { text: 'The plan is ready.' }],
        [REMINDER, tool('submit_plan', { planSummary: 'One page' })]
      );
      await eventually(() => status(projectId, 'awaiting_plan_approval'));
      expect(script).toEqual([]);
    });

    it('is reminded once', async () => {
      const projectId = await plan(
        [/Plan the project now/, { text: 'The plan is ready.' }],
        [REMINDER, { text: 'I submitted it.' }],
        [REMINDER, { text: 'never asked' }]
      );
      await eventually(() => expect(script).toHaveLength(1));
      await byPosition('project-manager').waitForQueue();
      expect(script).toHaveLength(1);
      status(projectId, 'planning');
    });

    it('is not reminded while its question waits for the user', async () => {
      const projectId = await plan(
        [
          /Plan the project now/,
          tool('ask_user', { question: 'Which colour?' }),
        ],
        [REMINDER, { text: 'never asked' }]
      );
      await eventually(async () =>
        expect(await inbox()).toContainEqual(
          expect.stringContaining('Which colour?')
        )
      );
      await byPosition('project-manager').waitForQueue();
      expect(script).toHaveLength(1);
      status(projectId, 'planning');
    });
  });

  describe('a lead that closes the last task and only says it is complete', () => {
    /** Runs a project of one task up to the turn that accepts it. */
    const accept = async (...then: typeof script) => {
      const projectId = await submit();
      script.push([
        /Plan the project now/,
        tool('submit_plan', { planSummary: 'One page' }),
      ]);
      await app.ceo.hiring.approveTeam(`team-${projectId}`);
      await eventually(() => status(projectId, 'awaiting_plan_approval'));
      const coder = byPosition('coder').getConfig();
      script.push(
        [
          /EXECUTION phase/,
          tool('task_create', {
            title: 'Write the page',
            description: 'index.html',
            definition_of_done: 'The page exists',
            owner: coder.name,
          }),
        ],
        [/You are assigned task T1/, tool('task_start', { task_id: 'T1' })],
        [
          /T1 \[in_progress\]/,
          tool('write_file', { path: 'index.html', content: '<h1>Hi</h1>' }),
        ],
        [
          /\{\\"success\\":true\}/,
          tool('task_submit', { task_id: 'T1', summary: 'Up' }),
        ],
        [/Task T1 submitted/, tool('read_file', { path: 'index.html' })],
        [
          /<h1>Hi<\/h1>/,
          tool('task_update', { task_id: 'T1', status: 'done' }),
        ],
        ...then
      );
      await app.ceo.projects.approveProjectPlan(projectId);
      return projectId;
    };
    const REMINDER = /saying so doesn't complete it/;

    it('is reminded in the same turn', async () => {
      const projectId = await accept(
        [/T1 \[done\]/, { text: 'All done. I will declare it complete.' }],
        [REMINDER, tool('project_complete', { summary: 'The page is up' })]
      );
      await eventually(() => status(projectId, 'completed'));
      expect(script).toEqual([]);
    });

    it('is not reminded while its question waits for the user', async () => {
      const projectId = await accept(
        [
          /T1 \[done\]/,
          tool('escalate', { title: 'Host it?', details: 'Where?' }),
        ],
        [/The user has your escalation/, { text: 'I wait for the answer.' }],
        [REMINDER, { text: 'never asked' }]
      );
      await eventually(() => expect(script).toHaveLength(1));
      await byPosition('project-manager').waitForQueue();
      expect(script).toHaveLength(1);
      status(projectId, 'executing');
    });
  });

  it('drafts lessons from what was sent back, for a project that opted in', async () => {
    const projectId = await submit();
    await app.ceo.projects.updateProject(projectId, { draftLessons: true });
    script.push([
      /Plan the project now/,
      tool('submit_plan', { planSummary: 'One page' }),
    ]);
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await eventually(() => status(projectId, 'awaiting_plan_approval'));
    const coder = byPosition('coder').getConfig();
    script.push(
      [
        /EXECUTION phase/,
        tool('task_create', {
          title: 'Write the page',
          description: 'index.html',
          definition_of_done: 'The page exists',
          owner: coder.name,
        }),
      ],
      [/You are assigned task T1/, tool('task_start', { task_id: 'T1' })],
      [
        /T1 \[in_progress\]/,
        tool('write_file', { path: 'index.html', content: '<h1>Hi</h1>' }),
      ],
      [
        /\{\\"success\\":true\}/,
        tool('task_submit', { task_id: 'T1', summary: 'Up' }),
      ],
      [/Task T1 submitted/, tool('read_file', { path: 'index.html' })],
      [
        /<h1>Hi<\/h1>/,
        tool('task_update', {
          task_id: 'T1',
          status: 'ready',
          note: 'The page has no title. Add one.',
        }),
      ],
      [
        /has no title[\s\S]*Call task_start/,
        tool('task_start', { task_id: 'T1' }),
      ],
      [
        /T1 \[in_progress\]/,
        tool('write_file', {
          path: 'index.html',
          content: '<title>Hi</title>',
        }),
      ],
      [
        /Replaced the existing index.html/,
        tool('task_submit', { task_id: 'T1', summary: 'Titled' }),
      ],
      [/Task T1 submitted/, tool('read_file', { path: 'index.html' })],
      [
        /<title>Hi<\/title>/,
        tool('task_update', { task_id: 'T1', status: 'done' }),
      ],
      [/T1 \[done\]/, tool('project_complete', { summary: 'The page is up' })],
      [
        /Review log[\s\S]*work of a coder, sent back[\s\S]*has no title/,
        tool('propose_lessons', {
          lessons: [
            {
              review: 'R1',
              closest: 'none',
              decision: 'new',
              lesson: 'Give every page a title.',
            },
          ],
        }),
      ]
    );

    await app.ceo.projects.approveProjectPlan(projectId);
    await eventually(async () =>
      expect(await inbox()).toContainEqual(
        expect.stringContaining('A lesson drafted from Site')
      )
    );
    expect(script).toEqual([]);
    expect(await app.office.getDatabase().lessonProposals.list()).toMatchObject(
      [{ position: 'coder', text: 'Give every page a title.', taskId: 'T1' }]
    );
  });

  it('gives a worker its task back when a turn ends without finishing it', async () => {
    const projectId = await submit();
    script.push([
      /Plan the project now/,
      tool('submit_plan', { planSummary: 'One page' }),
    ]);
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await eventually(() => status(projectId, 'awaiting_plan_approval'));
    const coder = byPosition('coder').getConfig();
    script.push(
      [
        /EXECUTION phase/,
        tool('task_create', {
          title: 'Write the page',
          description: 'index.html',
          definition_of_done: 'The page exists',
          owner: coder.name,
        }),
      ],
      [/You are assigned task T1/, tool('task_start', { task_id: 'T1' })],
      // The turn ends with the task in progress
      [/T1 \[in_progress\]/, { text: 'I will write it next.' }],
      [
        /Task T1 is not finished/,
        tool('write_file', { path: 'index.html', content: '<h1>Hi</h1>' }),
      ],
      [
        /\{\\"success\\":true\}/,
        tool('task_submit', { task_id: 'T1', summary: 'Up' }),
      ],
      [/Task T1 submitted/, tool('read_file', { path: 'index.html' })],
      [/<h1>Hi<\/h1>/, tool('task_update', { task_id: 'T1', status: 'done' })],
      [/T1 \[done\]/, tool('project_complete', { summary: 'The page is up' })]
    );

    await app.ceo.projects.approveProjectPlan(projectId);
    await eventually(() => status(projectId, 'completed'));
    expect(script).toEqual([]);
  });

  it('gives report fields over the API and picks up a changed notice', async () => {
    const projectId = await submit();
    fs.writeFileSync(
      path.join(home, 'templates', 'messages', 'project_completed.md'),
      'ALL DONE: {{projectName}} ({{summary}})'
    );
    script.push(
      [
        /Plan the project now/,
        tool('report_status', {
          status: 'Planning',
          done: 'Read the brief',
          next: 'Plan',
          blockers: '',
          risks: '',
        }),
      ],
      [/Report sent/, tool('submit_plan', { planSummary: 'p' })],
      [
        /EXECUTION phase/,
        tool('task_create', {
          title: 'Ship',
          description: 'Ship it',
          definition_of_done: 'Shipped',
        }),
      ],
      [
        /T1 \[(todo|ready)\]/,
        tool('task_update', { task_id: 'T1', status: 'done' }),
      ],
      [/T1 \[done\]/, tool('project_complete', { summary: 'shipped' })]
    );
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await eventually(() => status(projectId, 'awaiting_plan_approval'));

    const server = (app.api as any).server;
    if (!server.listening) {
      await new Promise(r => server.once('listening', r));
    }
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/v1/projects/${projectId}/messages?template=status_report`,
      { headers: officeHeaders(home) }
    );
    expect(await response.json()).toMatchObject({
      items: [
        {
          template: 'status_report',
          fields: { status: 'Planning', done: 'Read the brief', next: 'Plan' },
          markdown: expect.stringContaining('## Blockers\nNone'),
        },
      ],
    });

    // Changed while the office runs
    await new Promise(r => setTimeout(r, 600));
    const approval = await fetch(
      `http://127.0.0.1:${server.address().port}/api/v1/projects/${projectId}/approve-plan`,
      { method: 'POST', headers: officeHeaders(home) }
    );
    expect(approval.status).toBe(200);
    await eventually(async () =>
      expect(
        await app.office.getDatabase().events.list({
          types: ['api.mutation'],
          projectId,
        })
      ).toMatchObject([
        { data: { route: '/projects/:id/approve-plan', token: 'bootstrap' } },
      ])
    );
    await eventually(() => status(projectId, 'completed'));
    await eventually(async () =>
      expect(await inbox()).toEqual(
        expect.arrayContaining([
          expect.stringContaining('ALL DONE: Site (shipped)'),
        ])
      )
    );
  });

  it('records the lead reports and puts escalations in the inbox', async () => {
    const projectId = await submit();
    script.push(
      [
        /Plan the project now/,
        tool('report_status', {
          status: 'Planning',
          done: 'Read the brief',
          next: 'Plan',
          blockers: '',
          risks: '',
        }),
      ],
      [
        /Report sent/,
        tool('escalate', { title: 'Which colour?', details: 'Red or blue' }),
      ]
    );
    await app.ceo.hiring.approveTeam(`team-${projectId}`);

    await eventually(async () => {
      const events = await app.office
        .getDatabase()
        .events.list({ types: ['project.status_reported'] } as any);
      expect(JSON.stringify(events)).toContain('Read the brief');
    });
    await eventually(async () => {
      const item = (await app.ceo.inbox.listInbox()).find(i =>
        i.text.includes('Which colour?')
      );
      expect(item).toMatchObject({ projectId });
      expect(item?.text).toContain('Red or blue');
    });
  });

  it('pauses a project that loses its manager until a replacement is approved', async () => {
    const projectId = await submit();
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    const lead = byPosition('project-manager');

    await lead.terminate();

    status(projectId, 'paused');
    await expect(app.ceo.projects.resumeProject(projectId)).rejects.toThrow(
      /replacement/
    );
    const proposal = (await app.ceo.inbox.listInbox()).find(i =>
      i.id.startsWith('staff-')
    )!;
    expect(proposal.text).toContain('Replacement: 1 x project-manager');

    await app.ceo.hiring.approveStaff(proposal.id);

    status(projectId, 'planning');
    const replacement = byPosition('project-manager');
    expect(replacement.getConfig().id).not.toBe(lead.getConfig().id);
    expect(replacement.getConfig().lead).toBe(true);
    await eventually(() =>
      expect(
        backend.requests.some(r => r.messages.includes('Take over the project'))
      ).toBe(true)
    );
    await expect(app.ceo.hiring.approveStaff(proposal.id)).rejects.toThrow(
      /answered|approved/
    );
  });

  it('keeps the manager when its replacement would pass a hiring limit', async () => {
    const projectId = await submit();
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    const lead = byPosition('project-manager');
    await app.ceo.managerLost(lead.getConfig().id, 'it gave up');
    const [request] = await app.office
      .getDatabase()
      .staffRequests.list({ status: 'proposed' });
    const limits = (
      app.ceo as unknown as { globalConfig: { max_total_workers?: number } }
    ).globalConfig;

    limits.max_total_workers = 1;
    await expect(app.ceo.hiring.approveStaff(request!.id)).rejects.toThrow(
      /max_total_workers/
    );
    expect(lead.isRunning()).toBe(true);
    expect(byPosition('project-manager')).toBe(lead);

    // The manager it replaces doesn't count
    limits.max_total_workers = 2;
    await app.ceo.hiring.approveStaff(request!.id);
    expect(byPosition('project-manager')).not.toBe(lead);
  });

  it('does not replace a manager whose model calls failed', async () => {
    const projectId = await submit();
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    const lead = byPosition('project-manager');
    const failed = (cause: DeadMessageCause) =>
      app.events.emit({
        type: 'message.failed',
        actor: `worker:${lead.getConfig().id}`,
        projectId,
        data: {
          messageId: 'm1',
          from: 'ceo',
          to: `worker:${lead.getConfig().id}`,
          intent: 'delegate',
          subject: 'project',
          // The words don't decide it
          reason: 'dead after 3 attempts: Model fake on fake: whatever',
          dead: true,
          cause,
        },
      });

    await failed('model');
    await failed('lease');
    await new Promise(resolve => setTimeout(resolve, 50));
    status(projectId, 'planning');

    await failed('agent');
    await eventually(() => status(projectId, 'paused'));
  });

  it('proposes again after a replacement is rejected', async () => {
    const projectId = await submit();
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    await byPosition('project-manager').terminate();
    const open = () =>
      app.office.getDatabase().staffRequests.list({ status: 'proposed' });
    const [first] = await open();

    await app.ceo.hiring.rejectStaff(first!.id);
    status(projectId, 'paused');
    await expect(app.ceo.projects.resumeProject(projectId)).rejects.toThrow(
      /no project manager/
    );

    status(projectId, 'paused');
    expect((await open()).map(r => r.replaces)).toEqual([first!.replaces]);
  });

  it('proposes the staff a manager asks for, and hires them on approval', async () => {
    const projectId = await submit();
    script.push([
      /Plan the project now/,
      tool('request_staff', {
        position: 'tester',
        count: 1,
        reason: 'Someone must test',
      }),
    ]);
    await app.ceo.hiring.approveTeam(`team-${projectId}`);
    let id = '';
    await eventually(async () => {
      const [request] = await app.office
        .getDatabase()
        .staffRequests.list({ status: 'proposed' });
      expect(request?.positionId).toBe('tester');
      id = request!.id;
    });

    await app.ceo.hiring.approveStaff(id);

    expect(byPosition('tester').getConfig().current_project).toBe(projectId);
    status(projectId, 'planning');
  });

  it('says which proposed slots open the network', async () => {
    const projectId = await submit();
    const template = `id: fetcher
name: Fetcher
system_prompt: You look things up with code and report what you found.
tools:
  allowed: [execute_code]
execution:
  network: egress
`;
    const add = [{ op: 'add_slot', template }] as const;
    const open = (proposal: {
      slots: { template_id: string; network?: string | undefined }[];
    }) => proposal.slots.filter(s => s.network).map(s => s.template_id);

    const dry = await app.ceo.proposals.changeTeamProposal(projectId, add, {
      dryRun: true,
    });
    expect(open(dry)).toEqual(['fetcher']);
    const changed = await app.ceo.proposals.changeTeamProposal(projectId, add);
    expect(open(changed)).toEqual(['fetcher']);
    expect(open(await app.ceo.proposals.getTeamProposal(projectId))).toEqual([
      'fetcher',
    ]);
    // Said when shown, not kept
    expect(
      open(app.office.getTeam(`team-${projectId}`)!.proposal as never)
    ).toEqual([]);
  });

  it('spreads the workers over the lead and the further managers', async () => {
    const projectId = await submit();
    const team = app.office.getTeam(`team-${projectId}`)!;
    team.analysis.workstreams = ['web', 'data'];
    await app.ceo.proposals.changeTeamProposal(projectId, [
      { op: 'set_pm_count', count: 3 },
      { op: 'add_slot', template_id: 'coder' },
    ]);
    await app.ceo.hiring.approveTeam(`team-${projectId}`);

    // The lead keeps the first: its workers have no workstream
    expect(app.office.getTeam(`team-${projectId}`)?.workstreams).toMatchObject([
      { name: 'web', workerIds: [expect.any(String)] },
      { name: 'data', workerIds: [] },
    ]);
    const coders = workers().filter(w => w.getPosition().id === 'coder');
    expect(coders.map(w => w.getConfig().workstream ?? 'lead').sort()).toEqual([
      'lead',
      'web',
    ]);
    const stored = await app.office.getDatabase().teams.list();
    expect(stored.get(`team-${projectId}`)?.workstreams).toHaveLength(2);
    expect(workers().filter(w => w.getConfig().lead === true)).toHaveLength(1);
  });
});
