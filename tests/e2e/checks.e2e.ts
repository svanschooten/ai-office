import * as fs from 'fs';
import * as path from 'path';
import {
  dockerWithImage,
  TEST_IMAGE,
} from '../../packages/daemon/tests/runtime/execution/helpers';
import { matching, TestOffice } from './harness';

const CHECKS = `checks:
  - id: desks
    command: grep desks post.md || { echo 'post.md has no desks'; exit 1; }
`;

describe.skipIf(!dockerWithImage())('checks that take long', () => {
  let office: TestOffice;
  afterAll(() => office?.destroy());

  it('leave the model its time, and a turn its last try at the file', async () => {
    office = await TestOffice.create({
      scenario: ['checked-rewriter.yaml', 'happy.yaml'],
      config: {
        execution: { runner: 'docker', image: TEST_IMAGE },
        // Less than the checks of the turn take
        model_calls: { timeout_seconds: 4 },
      },
      timeoutMs: 60_000,
    });
    const { id, root } = await office.createProject('Blog', 'Write a post', {});
    fs.writeFileSync(
      path.join(root, '.ai-office/checks.yaml'),
      "checks:\n  - { id: desks, command: 'sleep 2; grep desks post.md' }\n"
    );
    await office.cli('approve', 'team', id);
    await office.status(id, 'awaiting_plan_approval');
    await office.cli('approve', 'plan', id);
    await office.completed(id);

    const events = await office.events();
    expect(
      matching(events, 'task.checks').map(
        e => (e.data as { sentBack: boolean }).sentBack
      )
    ).toEqual([true, true, true, false]);
    expect(matching(events, 'turn.finished', { ok: false })).toEqual([]);
  }, 180_000);
});

describe.skipIf(!dockerWithImage())('checks on hand-in', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['checked-writer.yaml', 'happy.yaml'],
      config: { execution: { runner: 'docker', image: TEST_IMAGE } },
      timeoutMs: 60_000,
    });
  });
  afterAll(() => office?.destroy());

  it('sends work that fails back to its worker, not to the manager', async () => {
    const { id, root } = await office.createProject('Blog', 'Write a post', {});
    fs.writeFileSync(path.join(root, '.ai-office/checks.yaml'), CHECKS);
    await office.cli('approve', 'team', id);
    await office.status(id, 'awaiting_plan_approval');
    await office.cli('approve', 'plan', id);
    await office.completed(id);

    const events = await office.events();
    expect(matching(events, 'task.checks').map(e => e.data)).toMatchObject([
      { sentBack: true, results: [{ id: 'desks', outcome: 'failed' }] },
      { sentBack: false, results: [{ id: 'desks', outcome: 'passed' }] },
    ]);
    // The manager saw it once, when it passed
    expect(
      matching(events, 'task.updated', { taskId: 'T1', to: 'review' })
    ).toHaveLength(1);
    const [task] = await office.cli<{ checkRun: unknown }[]>(
      'task',
      'list',
      '--project',
      id
    );
    expect(task!.checkRun).toMatchObject({
      bounces: 1,
      results: [{ outcome: 'passed', output: 'They have desks.' }],
    });
    const prompts = JSON.stringify(office.calls());
    expect(prompts).toContain('Checks run when a task is handed in');
    expect(prompts).toContain('post.md has no desks');
  }, 180_000);
});

describe.skipIf(!dockerWithImage())('checks a manager left out', () => {
  let office: TestOffice;
  afterAll(() => office?.destroy());

  it('run before the project is completed', async () => {
    office = await TestOffice.create({
      scenario: ['skipping-manager.yaml', 'happy.yaml'],
      config: { execution: { runner: 'docker', image: TEST_IMAGE } },
      timeoutMs: 60_000,
    });
    const { id, root } = await office.createProject('Blog', 'Write a post', {});
    fs.writeFileSync(path.join(root, '.ai-office/checks.yaml'), CHECKS);
    await office.cli('approve', 'team', id);
    await office.status(id, 'awaiting_plan_approval');
    await office.cli('approve', 'plan', id);
    await office.completed(id);

    // In the inbox only until the checks pass, which can be too short to see
    const { items } = await office.api().getMessages({ project: id });
    expect(
      items.find(m => m.subject === "Blog isn't finished: its checks fail")
    ).toMatchObject({ to: 'user', status: 'completed' });

    const events = await office.events();
    expect(matching(events, 'project.checks').map(e => e.data)).toMatchObject([
      { passed: false, results: [{ id: 'desks', outcome: 'failed' }] },
      { passed: true, results: [{ id: 'desks', outcome: 'passed' }] },
    ]);
    expect(fs.readFileSync(path.join(root, 'post.md'), 'utf8')).toContain(
      'desks'
    );
    expect(JSON.stringify(office.calls())).toContain('post.md has no desks');
    await office.inboxItem('Project Completed');
  }, 180_000);
});

describe.skipIf(!dockerWithImage())('checks of two projects', () => {
  let office: TestOffice;
  afterAll(() => office?.destroy());

  it('run one after the other when the PC has room for one', async () => {
    office = await TestOffice.create({
      scenario: ['happy.yaml', 'second-project.yaml'],
      config: {
        execution: { runner: 'docker', image: TEST_IMAGE },
        scheduler: { max_sandboxes: 1 },
      },
      timeoutMs: 60_000,
    });
    const projects = [];
    let shown = '';
    for (const name of ['Blog', 'News']) {
      const project = await office.createProject(name, 'Write a post', {});
      fs.writeFileSync(
        path.join(project.root, '.ai-office/checks.yaml'),
        "checks:\n  - { id: go, command: 'until [ -e go ]; do sleep 0.2; done' }\n"
      );
      projects.push(project);
      await office.cli('approve', 'team', project.id);
      await office.status(project.id, 'awaiting_plan_approval');
      await office.cli('approve', 'plan', project.id);
    }
    await office.until(
      async () =>
        (shown = (await office.asWritten(['worker', 'list'])).out).includes(
          'waiting: room'
        ),
      'a worker that waits for room',
      () => shown
    );
    expect((await office.asWritten(['status'])).out).toContain(
      'Sandboxes running: 1 of 1, waiting for room on this PC: 1'
    );

    for (const { root } of projects)
      fs.writeFileSync(path.join(root, 'go'), '');
    for (const { id } of projects) await office.completed(id);
    const events = await office.events();
    expect(matching(events, 'turn.finished', { ok: false })).toEqual([]);
  }, 180_000);
});
