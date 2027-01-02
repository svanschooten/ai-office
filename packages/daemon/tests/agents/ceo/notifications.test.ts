/** What the user is told of while they look elsewhere. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import { createOffice, OfficeApp } from '../../../src/composition';
import { OfficeDatabase } from '../../../src/store/office-database';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { notifyUser } from '../../../src/runtime/user-notices';
import { aboutTheDisk } from '../../../../../tests/helpers/disk';
import { stubEmbedder } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  FakeBackend,
  fakeBackend,
} from '../../../../../tests/helpers/fake-backend';
import { officeFrom08 } from '../../../../../tests/helpers/office-08';

describe('notifications', { timeout: 20_000 }, () => {
  let home: string;
  let root: string;
  let backend: FakeBackend;
  let database: OfficeDatabase;
  let app: OfficeApp;
  let projectId: string;
  let config: ReturnType<typeof loadOfficeConfig>;

  const read = () => app.ceo.notifications.read();
  const told = async () =>
    (await read()).items
      .filter(({ text }) => !aboutTheDisk(text))
      .map(({ kind, text }) => `${kind}: ${text}`);

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-notify-'));
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-site-'));
    backend = await fakeBackend();
    backend.reply = request => ({
      text: request.messages.includes('Available positions you can use')
        ? JSON.stringify({
            formal_name: 'Site',
            details: 'SECRET details',
            subprojects: [],
            team_composition: [
              { position_id: 'coder', count: 1, reason: 'code' },
            ],
            complexity_estimate: 'low',
          })
        : 'noted',
    });
    database = new OfficeDatabase(':memory:');
    officeFrom08(home);
    config = loadOfficeConfig({ home, env: {} });
    app = createOffice(config, {
      database,
      embeddings: stubEmbedder(),
      execution: new ExecutionService({ runner: 'disabled' } as never),
      models: backend.models,
    });
    await app.ceo.start();
    ({ projectId } = await app.ceo.projects.submitProject({
      description: 'A site',
      name: 'Site',
      rootDirectory: root,
    }));
    await eventually(() =>
      expect(app.office.getProject(projectId)?.status).toBe('proposed')
    );
  });

  afterEach(async () => {
    await app.ceo.stop();
    await backend.close();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('tells of a team until it is approved', async () => {
    expect(await told()).toEqual([
      'approvals: The team for Site waits for your approval',
    ]);
    await app.ceo.proposals.approveTeamProposal(projectId, {});
    expect(await told()).not.toContain(
      'approvals: The team for Site waits for your approval'
    );
  });

  it('tells of a plan that waits', async () => {
    const project = app.office.getProject(projectId)!;
    project.status = 'awaiting_plan_approval';
    expect(await told()).toContain(
      'approvals: The plan of Site waits for your approval'
    );
  });

  it('tells of a checkpoint each time it waits, also when paused', async () => {
    const project = app.office.getProject(projectId)!;
    project.status = 'executing';
    const { board, checkpoints, inbox } = app.ceo;
    await checkpoints.add(projectId, { kind: 'result' });
    await board.checkpoints.atTheEnd(projectId);
    const told1 = 'approvals: Site reached a checkpoint, and waits for you';
    expect(await told()).toContain(told1);
    const item = `checkpoint-${projectId}-C1`;
    expect((await inbox.listInbox()).map(i => i.id)).toContain(item);
    await expect(inbox.respondToInbox(item, 'ok')).rejects.toThrow(
      'checkpoint approve C1'
    );
    await expect(inbox.dismissInboxItem(item)).rejects.toThrow('checkpoint');
    project.status = 'paused';
    expect(await told()).toContain(told1);
    project.status = 'cancelled';
    expect(await told()).not.toContain(told1);
    project.status = 'executing';
    await checkpoints.approve(projectId, 'C1');
    expect(await told()).not.toContain(told1);
  });

  it('tells of a question once, and not what it asks', async () => {
    await app.ceo.handleIncomingMessage({
      id: 'q1',
      from: 'worker:w1',
      to: 'ceo',
      intent: 'request',
      subject: 'Question',
      markdown: 'SECRET question?',
      projectId,
      createdAt: new Date().toISOString(),
      metadata: { workerName: 'Kai', projectId },
    });
    const questions = (await read()).items.filter(i => i.kind === 'questions');
    expect(questions).toMatchObject([
      { id: 'q1', text: 'Kai has a question about Site', projectId },
    ]);
    expect(JSON.stringify(await read())).not.toContain('SECRET');
  });

  it('tells who answered, and not what', async () => {
    const answer = (id: string, from: 'ceo' | 'worker:w1', more: object) =>
      database.messages.insert(
        {
          id,
          from,
          to: 'user',
          intent: 'response',
          subject: 'Re: SECRET',
          markdown: 'SECRET answer',
          createdAt: new Date().toISOString(),
          ...more,
        },
        { deliveredAt: new Date().toISOString() }
      );
    await answer('a1', 'ceo', {});
    await answer('a2', 'worker:w1', {
      projectId,
      metadata: { workerName: 'Kai' },
    });
    const answers = await told();
    expect(answers).toContain('answers: The CEO answered your message');
    expect(answers).toContain('answers: Kai answered your message about Site');
    expect(JSON.stringify(answers)).not.toContain('SECRET');
  });

  it('lists every kind to be counted, also on none, and says when one comes', async () => {
    const heard: unknown[] = [];
    app.events.subscribe(event => {
      if (event.type === 'inbox.added') heard.push(event.data);
    });
    const notice = (kind: 'budgets' | 'other') =>
      notifyUser(database.messages, {
        subject: `About ${kind}`,
        markdown: 'SECRET',
        notify: { kind, text: `Told of ${kind}` },
      });
    await notice('budgets');
    await notice('other');
    await eventually(() =>
      expect(heard).toMatchObject([
        { subject: 'About budgets' },
        { subject: 'About other' },
      ])
    );
    // `other` is on none at first
    expect(await told()).toContain('budgets: Told of budgets');
    expect(await told()).toContain('other: Told of other');

    config.global.notifications.kinds.budgets = 'none';
    expect(await told()).toContain('budgets: Told of budgets');
  });
});
