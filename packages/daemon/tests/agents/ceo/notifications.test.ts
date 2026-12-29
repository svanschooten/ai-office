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
import { stubEmbedder } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  FakeBackend,
  fakeBackend,
} from '../../../../../tests/helpers/fake-backend';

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
    (await read()).items.map(({ kind, text }) => `${kind}: ${text}`);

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

  it('tells of the kinds that are switched on, and says when one comes', async () => {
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
    expect(await told()).toContain('budgets: Told of budgets');
    expect(await told()).not.toContain('other: Told of other');

    const { kinds } = config.global.notifications;
    kinds.budgets = false;
    kinds.other = true;
    expect(await told()).not.toContain('budgets: Told of budgets');
    expect(await told()).toContain('other: Told of other');
  });
});
