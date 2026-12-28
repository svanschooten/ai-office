import * as fs from 'fs';
import * as path from 'path';
import { matching, TestOffice } from './harness';

describe('a crash', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['slow-writer.yaml', 'happy.yaml'],
    });
  });
  afterAll(() => office?.destroy());

  it('loses nothing: the project is paused and resumes where it was', async () => {
    const { id } = await office.startProject();
    await office.called('slow');
    // The manager's turns are over; only the writer's is lost
    const pm = await office.worker('project-manager');
    await office.event('turn.finished', { workerId: pm.id }, 2);
    await office.crash();
    office.setScenario('happy.yaml');
    // Its number now belongs to another program, as it may after a reboot
    fs.writeFileSync(path.join(office.home, 'daemon.pid'), `${process.pid}`);
    await office.start();

    await office.status(id, 'paused');
    await office.inboxItem('resume');
    await office.cli('project', 'resume', id);
    await office.event('worker.recovered', { position: 'writer' });
    await office.status(id, 'completed');

    const events = await office.events();
    // Nothing was done over from the start
    expect(matching(events, 'project.analyzed')).toHaveLength(1);
    expect(matching(events, 'worker.hired')).toHaveLength(2);
    expect(matching(events, 'task.created')).toHaveLength(1);
    expect(await office.cli('events', 'verify')).toMatchObject({ ok: true });
  });
});

describe('pausing and terminating a worker mid-turn', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['slow-writer.yaml', 'happy.yaml'],
    });
  });
  afterAll(() => office?.destroy());

  it('interrupts the model call at once', async () => {
    await office.startProject();
    await office.called('slow');
    const writer = await office.worker('writer');
    const scope = { workerId: writer.id };

    await office.cli('worker', 'pause', writer.name);
    await office.event('worker.status_changed', { ...scope, to: 'paused' });
    const interrupted = await office.event('turn.finished', scope);
    expect(interrupted.data).toMatchObject({ ok: false });
    // The interrupted call is on record all the same
    await office.event('llm.call', scope);

    // Its input waited: resumed, it takes the task again
    await office.cli('worker', 'resume', writer.name);
    await office.called('slow', 2);
    await office.cli('worker', 'terminate', writer.name);
    await office.event('worker.terminated', scope);
    await office.event('turn.finished', scope, 2);

    const events = await office.events();
    const ended = matching(events, 'worker.terminated', scope)[0]!;
    expect(
      matching(events, 'turn.started', scope).filter(e => e.seq > ended.seq)
    ).toEqual([]);
    expect(matching(events, 'message.failed')).toEqual([]);
  });
});

describe('moving a project', () => {
  let office: TestOffice;
  beforeAll(async () => {
    office = await TestOffice.create({
      scenario: ['slow-writer.yaml', 'happy.yaml'],
    });
  });
  afterAll(() => office?.destroy());

  it('goes on in the new folder, with the same team and tasks', async () => {
    const { id, root } = await office.startProject();
    await office.called('slow');
    await office.cli('project', 'pause', id);
    const writer = await office.worker('writer');
    await office.event('turn.finished', { workerId: writer.id });

    const moved = office.projectRoot('moved');
    fs.renameSync(root, moved);
    // Which project it is comes from the folder's own project.json
    const lost = await office.asWritten(['project', 'status'], moved);
    expect(lost.err).toContain(`ai-office project move '${moved}' ${id}`);
    await office.cli('project', 'move', moved, id);

    // It is still there after a restart
    await office.stop();
    office.setScenario('happy.yaml');
    await office.start();
    await office.cli('project', 'resume', id);
    await office.completed(id);
    expect(fs.existsSync(path.join(moved, 'post.md'))).toBe(true);
    expect(fs.existsSync(root)).toBe(false);
    expect(matching(await office.events(), 'worker.hired')).toHaveLength(2);
  });
});
