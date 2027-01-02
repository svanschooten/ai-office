/** The questions of the CEO's analysis, answered by the user. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadOfficeConfig } from '@svanschooten/ai-office-core/config';
import {
  ConflictError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import {
  ProjectDocument,
  planVersion,
} from '@svanschooten/ai-office-core/project-document';
import { createOffice, OfficeApp } from '../../../src/composition';
import { OfficeDatabase } from '../../../src/store/office-database';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { aboutTheDisk } from '../../../../../tests/helpers/disk';
import { stubEmbedder } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  FakeBackend,
  fakeBackend,
  planFirst,
} from '../../../../../tests/helpers/fake-backend';
import { officeFrom08 } from '../../../../../tests/helpers/office-08';

describe('questions of the analysis', { timeout: 20_000 }, () => {
  let home: string;
  let root: string;
  let backend: FakeBackend;
  let app: OfficeApp;
  let questions: string[];

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-questions-'));
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-site-'));
    officeFrom08(home);
    const config = loadOfficeConfig({ home, env: {} });
    questions = ['Which colour?', 'How fast?'];
    backend = await fakeBackend();
    backend.reply = planFirst(request => {
      if (request.messages.includes('Available positions you can use')) {
        const analysis = {
          formal_name: 'Site',
          details: 'A small site',
          subprojects: [],
          team_composition: [
            { position_id: 'coder', count: 1, reason: 'code' },
          ],
          complexity_estimate: 'low',
          questions,
          ambiguities: ['The tone is not given', 'No size'],
        };
        return { text: JSON.stringify(analysis) };
      }
      const latest = JSON.stringify(
        (JSON.parse(request.messages) as unknown[]).at(-1)
      );
      return latest.includes('Plan the project now')
        ? {
            text: '',
            tool: { name: 'submit_plan', arguments: { planSummary: 'plan' } },
          }
        : { text: 'noted' };
    });
    app = createOffice(
      { ...config, server: { ...config.server, port: 0 } },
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
    for (const dir of [home, root]) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  const project = (id: string) => app.office.getProject(id)!;
  const reaches = (id: string, status: string) =>
    eventually(() => expect(project(id).status).toBe(status));
  const document = () =>
    fs.readFileSync(path.join(root, '.ai-office', 'project.md'), 'utf8');
  const submit = async () => {
    const { projectId } = await app.ceo.projects.submitProject({
      description: 'Build a site',
      rootDirectory: root,
    });
    await reaches(projectId, 'proposed');
    await eventually(() => expect(document()).toContain('How fast?'));
    return projectId;
  };
  const heard = (text: string) =>
    backend.requests.filter(r => r.messages.includes(text));

  it('keeps an answer, also through a new analysis', async () => {
    const id = await submit();
    await app.ceo.projects.answerQuestion(id, 'Which colour?', 'Deep blue');
    expect(document()).toContain('- [x] Which colour?\n  > Deep blue');
    expect(document()).toContain('- [ ] How fast?');
    const stored = await app.office.getDatabase().projects.get(id);
    expect(stored?.answers).toEqual({ 'Which colour?': 'Deep blue' });

    questions = ['For whom?'];
    await app.ceo.projects.reEvaluateProject(id);
    await eventually(() => expect(document()).toContain('For whom?'));
    expect(heard('Deep blue')).toHaveLength(1);
    expect(project(id).questions).toEqual(['Which colour?', 'For whom?']);
    expect(document()).toContain('  > Deep blue');
  });

  it('gives the lead the answers from before, and tells it of later ones', async () => {
    const id = await submit();
    await app.ceo.projects.answerQuestion(id, 'Which colour?', 'Deep blue');
    await app.ceo.hiring.approveTeam(`team-${id}`);
    await reaches(id, 'awaiting_plan_approval');
    const [kickoff] = heard('Plan the project now');
    expect(kickoff!.messages).toContain('Deep blue');

    await app.ceo.projects.answerQuestion(id, 'How fast?', 'Within a second');
    await eventually(() =>
      expect(heard('Answer: Within a second').length).toBeGreaterThan(0)
    );
    await app.ceo.projects.answerQuestion(id, 'How fast?', 'Within two');
    await eventually(() =>
      expect(heard('changed the answer to').length).toBeGreaterThan(0)
    );
  });

  it('lets the user answer or dismiss what is unclear, outside the inbox', async () => {
    const id = await submit();
    const inbox = async () =>
      (await app.ceo.inbox.listInbox())
        .map(i => i.text)
        .filter(text => !aboutTheDisk(text));
    expect(await inbox()).toEqual([
      expect.stringContaining('It has 4 open questions'),
    ]);
    await app.ceo.projects.dismissAmbiguity(id, 'The tone is not given');
    await app.ceo.projects.answerQuestion(id, 'No size', 'Small');
    expect(await inbox()).toEqual([
      expect.stringContaining('It has 2 open questions'),
    ]);
    expect(document()).toContain(
      '- [x] The tone is not given\n  > Dismissed by the user'
    );
    const stored = await app.office.getDatabase().projects.get(id);
    expect(stored).toMatchObject({
      ambiguities: ['The tone is not given', 'No size'],
      dismissed: ['The tone is not given'],
      answers: { 'No size': 'Small' },
    });
    await expect(
      app.ceo.projects.dismissAmbiguity(id, 'No size')
    ).rejects.toThrow(ConflictError);
    await expect(
      app.ceo.projects.dismissAmbiguity(id, 'Which colour?')
    ).rejects.toThrow(ValidationError);

    await app.ceo.hiring.approveTeam(`team-${id}`);
    await reaches(id, 'awaiting_plan_approval');
    const [kickoff] = heard('Plan the project now');
    expect(kickoff!.messages).toContain('leaves these to you');

    // Answered after all
    await app.ceo.projects.answerQuestion(
      id,
      'The tone is not given',
      'Cheerful'
    );
    expect(project(id).dismissed).toEqual([]);
    expect(document()).toContain('- [x] The tone is not given\n  > Cheerful');
  });

  it('has the lead leave a plan alone that waits for approval', async () => {
    const id = await submit();
    await app.ceo.hiring.approveTeam(`team-${id}`);
    await reaches(id, 'awaiting_plan_approval');
    await app.ceo.projects.answerQuestion(id, 'How fast?', 'Within a second');
    await eventually(() =>
      expect(heard('Answer: Within a second').length).toBeGreaterThan(0)
    );
    expect(heard('leave the Plan section').length).toBeGreaterThan(0);
    expect(heard('Change the plan or the tasks')).toHaveLength(0);

    await app.ceo.projects.approveProjectPlan(id);
    await reaches(id, 'executing');
    await app.ceo.projects.answerQuestion(id, 'Which colour?', 'Deep blue');
    await eventually(() =>
      expect(heard('Change the plan or the tasks').length).toBeGreaterThan(0)
    );
  });

  it('answers only the plan that was shown, and approves no empty one', async () => {
    const id = await submit();
    await app.ceo.hiring.approveTeam(`team-${id}`);
    await reaches(id, 'awaiting_plan_approval');
    const write = (plan: string) =>
      new ProjectDocument(root).update(doc => doc.set('Plan', plan));
    await write('1. Build the site');
    const shown = planVersion('1. Build the site');

    // The manager writes it again while the user reads
    await write('1. Build a shop');
    const budget = { tokens: 500 };
    await expect(
      app.ceo.projects.approveProjectPlan(id, budget, shown)
    ).rejects.toThrow(/plan has changed/);
    await expect(
      app.ceo.projects.rejectProjectPlan(id, 'Smaller', shown)
    ).rejects.toThrow(ConflictError);
    expect(project(id).status).toBe('awaiting_plan_approval');
    expect(project(id).budget?.tokens).not.toBe(500);

    await write('### Plan');
    await expect(app.ceo.projects.approveProjectPlan(id)).rejects.toThrow(
      /empty/
    );

    await write('1. Build a shop');
    await app.ceo.projects.approveProjectPlan(
      id,
      budget,
      planVersion('1. Build a shop')
    );
    await reaches(id, 'executing');
    expect(project(id).budget).toMatchObject(budget);
  });

  it('tells the lead though project.md fails, which the same answer mends', async () => {
    const id = await submit();
    await app.ceo.hiring.approveTeam(`team-${id}`);
    await reaches(id, 'awaiting_plan_approval');
    // Its last write, which would undo the link
    await eventually(() =>
      expect(document()).toContain('Status: awaiting_plan_approval')
    );
    // The office refuses to write a hard-linked document
    const link = path.join(root, 'link.md');
    fs.linkSync(path.join(root, '.ai-office', 'project.md'), link);
    await app.ceo.projects.answerQuestion(id, 'How fast?', 'Within a second');
    fs.rmSync(link);
    await eventually(() =>
      expect(heard('Answer: Within a second').length).toBeGreaterThan(0)
    );
    expect(document()).not.toContain('Within a second');

    await app.ceo.projects.answerQuestion(id, 'How fast?', 'Within a second');
    expect(document()).toContain('- [x] How fast?\n  > Within a second');
  });

  it('takes an answer again that could not be kept', async () => {
    const id = await submit();
    const database = app.office.getDatabase();
    const save = database.projects.save.bind(database.projects);
    database.projects.save = async () => {
      throw new Error('database is busy');
    };
    await expect(
      app.ceo.projects.answerQuestion(id, 'How fast?', 'Fast')
    ).rejects.toThrow('busy');
    await expect(
      app.ceo.projects.dismissAmbiguity(id, 'No size')
    ).rejects.toThrow('busy');
    expect(project(id).dismissed).toBeUndefined();
    database.projects.save = save;
    await app.ceo.projects.answerQuestion(id, 'How fast?', 'Fast');
    expect((await database.projects.get(id))?.answers).toEqual({
      'How fast?': 'Fast',
    });
  });

  it('refuses what is not asked, and a project that has ended', async () => {
    const id = await submit();
    await expect(
      app.ceo.projects.answerQuestion(id, 'Why?', 'So')
    ).rejects.toThrow(ValidationError);
    await app.office.lifecycle.project(project(id), 'cancel', 'test');
    await expect(
      app.ceo.projects.answerQuestion(id, 'How fast?', 'Fast')
    ).rejects.toThrow(ConflictError);
    expect(project(id).answers).toBeUndefined();
  });

  it('has the CEO say where to answer', async () => {
    const id = await submit();
    await app.ceo.projects.answerQuestion(id, 'Which colour?', 'Deep blue');
    await app.ceo.getMessageBus().publish({
      id: 'chat',
      from: 'user',
      to: 'ceo',
      intent: 'request',
      subject: 'Speed',
      markdown: 'It must be fast',
      projectId: id,
      createdAt: new Date().toISOString(),
    });
    await eventually(() =>
      expect(heard('It must be fast').length).toBeGreaterThan(0)
    );
    const [asked] = heard('It must be fast');
    expect(asked!.messages).toContain('- How fast?');
    expect(asked!.messages).not.toContain('- Which colour?');
    expect(asked!.messages).toContain('ai-office project answer');
  });
});
