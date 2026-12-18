import * as fs from 'fs';
import * as path from 'path';
import { TestOffice } from './harness';

describe('a hot-reloaded template', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({ scenario: ['happy.yaml'] });
  });
  afterAll(() => office?.destroy());

  it('is what a reloaded worker works from', async () => {
    const { id } = await office.createProject();
    await office.cli('approve', 'team', id);
    await office.status(id, 'awaiting_plan_approval');
    const writer = await office.worker('writer');
    const asWriter = () =>
      office.calls().filter(c => c.system.includes('content writer'));

    // A turn on the template it was hired with, so the reload has to change it
    await office.cli('message', 'send', `worker:${writer.name}`, 'Hello');
    await office.event('turn.finished', { workerId: writer.id });
    const before = asWriter();
    expect(before).not.toHaveLength(0);
    for (const call of before) {
      expect(call.system).not.toContain('You love semicolons.');
    }

    const shipped = fs.readFileSync(
      path.resolve(__dirname, '../../packages/core/positions/writer.yaml'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(office.home, 'positions', 'writer.yaml'),
      shipped.replace(
        'You are an expert content writer.',
        'You are an expert content writer. You love semicolons.'
      )
    );
    await office.event('position.updated', {
      positionId: 'writer',
      level: 'user',
    });
    await office.cli('worker', 'reload', writer.name);
    await office.event('worker.reloaded', { workerId: writer.id });
    await office.cli('approve', 'plan', id);
    await office.status(id, 'completed');

    const after = asWriter().slice(before.length);
    expect(after).not.toHaveLength(0);
    for (const call of after) {
      expect(call.system).toContain('You love semicolons.');
    }
  });
});

describe('a playbook', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({ scenario: ['happy.yaml'] });
  });
  afterAll(() => office?.destroy());

  const playbook = (when: string) =>
    `---\nid: house-style\ntitle: House style\nwhen: ${when}\n---\n\nUse short sentences.\n`;

  it("is in a reloaded worker's prompt, in the version it was reloaded to", async () => {
    const { id } = await office.createProject();
    await office.cli('approve', 'team', id);
    await office.status(id, 'awaiting_plan_approval');
    const writer = await office.worker('writer');
    const asWriter = () =>
      office.calls().filter(c => c.system.includes('content writer'));

    const playbooks = path.join(office.home, 'playbooks');
    fs.mkdirSync(playbooks, { recursive: true });
    fs.writeFileSync(
      path.join(playbooks, 'house-style.md'),
      playbook('Before you write a first draft')
    );
    const shipped = fs.readFileSync(
      path.resolve(__dirname, '../../packages/core/positions/writer.yaml'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(office.home, 'positions', 'writer.yaml'),
      shipped.replace(/^playbooks: .*$/m, 'playbooks: [house-style]')
    );
    await office.event('position.updated', {
      positionId: 'writer',
      level: 'user',
    });
    await office.cli('worker', 'reload', writer.name);
    await office.event('worker.reloaded', { workerId: writer.id });

    // Only the playbook changes: a reload moves the worker to it
    fs.writeFileSync(
      path.join(playbooks, 'house-style.md'),
      playbook('Before you write anything at all')
    );
    for (let tries = 0; tries < 50; tries++) {
      await office.cli('worker', 'reload', writer.name);
      const reloads = (await office.events()).filter(
        e => e.type === 'worker.reloaded' && e.workerId === writer.id
      );
      if (reloads.length >= 2) break;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    await office.event('worker.reloaded', { workerId: writer.id }, 2);
    await office.cli('approve', 'plan', id);
    await office.status(id, 'completed');

    const calls = asWriter();
    expect(calls).not.toHaveLength(0);
    for (const call of calls) {
      expect(call.system).toContain(
        '- house-style: Before you write anything at all'
      );
      expect(call.system).not.toContain('first draft');
      expect(call.tools).toContain('read_playbook');
    }
  });
});
