import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createClient } from '@libsql/client';
import type { Checkpoint } from '@svanschooten/ai-office-core/checkpoints';
import type { Check } from '@svanschooten/ai-office-core/diagnosis';
import type { InboxMessage } from '@svanschooten/ai-office-core/message';
import type {
  Project,
  ProjectStatus,
} from '@svanschooten/ai-office-core/types';
import { diagnose } from '../src/doctor';
import { OfficeDatabase } from '../src/store/office-database';

let base: string;
let home: string;
let file: string;

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-standing-'));
  home = path.join(base, 'home');
  fs.mkdirSync(home);
  file = path.join(home, 'office.db');
});

afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

/** A real office database with these rows in it, closed again. */
async function office(
  fill: (database: OfficeDatabase) => Promise<void>
): Promise<void> {
  const database = new OfficeDatabase(file);
  try {
    await database.initializeSchema();
    await fill(database);
    await database.db.execute('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally {
    await database.close();
  }
}

const projects =
  (...rows: Project[]) =>
  async (database: OfficeDatabase) => {
    for (const row of rows) await database.projects.save(row);
  };

const project = (
  id: string,
  status: ProjectStatus,
  extra: Partial<Project> = {}
): Project => ({
  id,
  name: `Project ${id}`,
  description: '',
  rootDirectory: path.join(base, id),
  status,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
  ...extra,
});

/** A checkpoint of a project that is reached and waits for the user. */
const checkpoint = (projectId: string, reachedAt: string): Checkpoint => ({
  id: 'C1',
  projectId,
  kind: 'design',
  text: 'The design is ready',
  approval: true,
  status: 'waiting',
  after: [],
  meanwhile: [],
  rounds: 1,
  createdAt: '2026-12-02T10:00:00.000Z',
  reachedAt,
});

/** A question a project asks the user; the store keeps it as waiting. */
const question = (id: string, projectId: string): InboxMessage => ({
  id,
  from: `project:${projectId}`,
  to: 'ceo',
  intent: 'request',
  subject: 'Question',
  markdown: 'Which colour should it be?',
  projectId,
  createdAt: '2026-12-21T10:00:00.000Z',
  receivedAt: '2026-12-21T10:00:00.000Z',
  status: 'pending',
});

/**
 * A notice the office sends the user when a budget runs out; the store keeps
 * which limit it names.
 */
const notice = (
  id: string,
  projectId: string,
  subject: string,
  budget: string
): InboxMessage => ({
  id,
  from: 'ceo',
  to: 'user',
  intent: 'notification',
  subject,
  markdown: 'The budget ran out',
  projectId,
  metadata: {
    projectId,
    budget,
    ...(subject.startsWith('Budget reached') ? { budgetReached: true } : {}),
  },
  createdAt: '2026-12-21T10:00:00.000Z',
  receivedAt: '2026-12-21T10:00:00.000Z',
  status: 'pending',
});

const standing = async (): Promise<Check | undefined> =>
  (await diagnose({ home, env: {} })).find(
    check => check.name === 'projects standing still'
  );

/** Every row of the tables the check reads. */
const rows = async (): Promise<string> => {
  const client = createClient({ url: `file:${file}` });
  try {
    const tables = await Promise.all(
      ['projects', 'checkpoints', 'messages'].map(table =>
        client.execute(`SELECT * FROM ${table}`)
      )
    );
    return JSON.stringify(tables.map(table => table.rows));
  } finally {
    await client.close();
  }
};

const digest = () =>
  createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** What the doctor says of one project, after its name and date. */
const ONE_LINE = '1 project stands still\n  Project p1 (since 2026-12-20): ';

describe('doctor: projects standing still', () => {
  it.each([
    ['its tokens', 'project tokens', '--tokens <n>'],
    ['its cost', 'project cost', '--cost <dollars>'],
    ["a worker's tokens", 'worker tokens', '--worker-tokens <n>'],
  ])(
    'names a project paused for its budget, with the limit that ran out (%s) to raise first',
    async (_limit, scope, option) => {
      await office(async database => {
        await projects(project('p1', 'paused', { pauseReason: 'budget' }))(
          database
        );
        // The notice the office sends at the pause says which limit ran out
        await database.inbox.add(
          'user',
          notice('m1', 'p1', 'Budget reached: Project p1', scope)
        );
      });

      const check = await standing();
      expect(check?.status).toBe('ok');
      expect(check?.message).toBe(
        ONE_LINE +
          'it used up its budget, and is paused. ' +
          `Raise its budget first: ai-office project budget p1 ${option}. ` +
          'Then resume it: ai-office project resume p1'
      );
    }
  );

  it('takes the limit from the newest notice of a pause', async () => {
    await office(async database => {
      await projects(project('p1', 'paused', { pauseReason: 'budget' }))(
        database
      );
      await database.inbox.add(
        'user',
        notice('m1', 'p1', 'Budget reached: Project p1', 'project tokens')
      );
      await database.inbox.add(
        'user',
        notice('m2', 'p1', 'Budget reached: Project p1', 'worker tokens')
      );
    });

    const check = await standing();
    expect(check?.message).toBe(
      ONE_LINE +
        'it used up its budget, and is paused. ' +
        'Raise its budget first: ai-office project budget p1 --worker-tokens <n>. ' +
        'Then resume it: ai-office project resume p1'
    );
  });

  it('names all three forms when the store does not say which limit ran out', async () => {
    await office(async database => {
      await projects(
        project('p1', 'paused', { pauseReason: 'budget' }),
        project('p2', 'paused', { pauseReason: 'budget' })
      )(database);
      // A warning names a limit, but is not the pause; nor is another project's
      // notice: p2 has its own, for its cost
      await database.inbox.add(
        'user',
        notice('m1', 'p1', 'Budget running low: Project p1', 'project tokens')
      );
      await database.inbox.add(
        'user',
        notice('m2', 'p2', 'Budget reached: Project p2', 'project cost')
      );
    });

    const check = await standing();
    expect(check?.status).toBe('ok');
    expect(check?.message).toBe(
      '2 projects stand still\n  Project p1 (since 2026-12-20): ' +
        'it used up its budget, and is paused. ' +
        'Raise its budget first, for the limit that ran out: ai-office project budget p1 --tokens <n>, --cost <dollars> or --worker-tokens <n>. ' +
        'Then resume it: ai-office project resume p1\n' +
        '  Project p2 (since 2026-12-20): it used up its budget, and is paused. ' +
        'Raise its budget first: ai-office project budget p2 --cost <dollars>. ' +
        'Then resume it: ai-office project resume p2'
    );
  });

  it.each([
    // A pause by the user needs no step first
    {
      who: 'the user',
      reason: undefined,
      line: 'you paused it. ai-office project resume p1',
    },
    {
      who: 'a crash of the office',
      reason: 'recovered_after_crash',
      line:
        'the office stopped unexpectedly, and it is paused. ' +
        'Check its work, then resume it: ai-office project resume p1',
    },
    {
      // Resuming is refused until the replacement is approved
      who: 'the loss of its project manager',
      reason: 'project_manager',
      line:
        'it lost its project manager, and is paused. ' +
        'Approve the replacement the office proposed, which resumes it: ' +
        'ai-office approve staff <request>. ' +
        'ai-office inbox list shows the request',
    },
    {
      who: "a folder in the office's data folder",
      reason: 'office_folder',
      line:
        "its folder reaches the office's data folder, and is paused. " +
        'Move its folder out of there, then say where it is: ' +
        'ai-office project move <folder> p1. ' +
        'Then resume it: ai-office project resume p1',
    },
    {
      // Resuming is refused until the model or the rule is another
      who: 'a model that may not get its text',
      reason: 'text_rule',
      line:
        'a model may not get its text, and it is paused. ' +
        'Move that worker to another model: ai-office worker update <name> ' +
        '(or ai-office ceo update), or change the rule: ' +
        'ai-office project text anywhere p1. ' +
        'Then resume it: ai-office project resume p1',
    },
  ])(
    'names a project paused for $who, with what it needs first',
    async ({ reason, line }) => {
      await office(projects(project('p1', 'paused', { pauseReason: reason })));

      const check = await standing();
      expect(check?.status).toBe('ok');
      expect(check?.message).toBe(ONE_LINE + line);
    }
  );

  it('names a project that waits for the approval of its team', async () => {
    await office(projects(project('p1', 'proposed')));

    const check = await standing();
    expect(check?.status).toBe('ok');
    expect(check?.message).toBe(
      ONE_LINE +
        'it waits for your approval of its team. ' +
        'ai-office approve team p1'
    );
  });

  it('names a project that waits for the approval of its plan', async () => {
    await office(projects(project('p1', 'awaiting_plan_approval')));

    const check = await standing();
    expect(check?.status).toBe('ok');
    expect(check?.message).toBe(
      ONE_LINE +
        'it waits for your approval of its plan. ' +
        'ai-office approve plan p1'
    );
  });

  it('names a project that failed, on one line', async () => {
    await office(projects(project('p1', 'failed', { name: 'Project\np1' })));

    expect((await standing())?.message).toBe(
      ONE_LINE +
        'it failed, or you rejected its team. ' +
        'Have it analyzed again: ai-office project resume p1'
    );
  });

  it('names a project that asks for help, until you answered', async () => {
    const stuck = (id: string, status: InboxMessage['status']) => ({
      ...notice(id, 'p1', 'Stuck', ''),
      intent: 'escalation' as const,
      status,
    });
    await office(async database => {
      await projects(project('p1', 'executing'))(database);
      await database.inbox.add('user', stuck('m1', 'pending'));
    });
    expect((await standing())?.message).toBe(
      '1 project stands still\n' +
        '  Project p1 (since 2026-12-21): it is stuck, and asks for your help. ' +
        'ai-office inbox reply m1 "<your answer>"'
    );
    await office(database => database.inbox.setStatus('m1', 'completed'));
    expect((await standing())?.message).toContain('No project is paused');
  });

  it('names a project that waits for the answer to its question', async () => {
    await office(async database => {
      await projects(project('p1', 'executing'))(database);
      await database.inbox.add('user', question('m1', 'p1'));
    });

    const check = await standing();
    expect(check?.status).toBe('ok');
    expect(check?.message).toBe(
      '1 project stands still\n' +
        '  Project p1 (since 2026-12-21): it waits for your answer to a question. ' +
        'ai-office inbox reply m1 "<your answer>"'
    );
  });

  it('names a project with a call of a tool that waits for approval', async () => {
    await office(async database => {
      await projects(project('p1', 'executing'))(database);
      await database.inbox.add('user', {
        ...question('m1', 'p1'),
        metadata: { connectionCall: 'm1' },
      });
    });

    expect((await standing())?.message).toBe(
      '1 project stands still\n' +
        '  Project p1 (since 2026-12-21): it waits for your approval of a call. ' +
        'See what it sends: ai-office connection call m1. ' +
        'Then send it: ai-office connection approve m1'
    );
  });

  it('says since when it waits, not when it was last edited', async () => {
    await office(async database => {
      await projects(project('p1', 'paused'))(database);
      await database.events.append(
        {
          type: 'project.status_changed',
          actor: 'user',
          projectId: 'p1',
          data: { from: 'executing', to: 'paused' },
        },
        '2026-12-15T10:00:00.000Z'
      );
    });
    expect((await standing())?.message).toContain(
      'Project p1 (since 2026-12-15)'
    );
  });

  it('names a project that waits at a checkpoint', async () => {
    await office(async database => {
      await projects(project('p1', 'executing'))(database);
      await database.checkpoints.save(
        checkpoint('p1', '2026-12-22T10:00:00.000Z')
      );
    });

    const check = await standing();
    expect(check?.status).toBe('ok');
    expect(check?.message).toBe(
      '1 project stands still\n' +
        '  Project p1 (since 2026-12-22): it waits for you at checkpoint C1. ' +
        'ai-office checkpoint approve C1 --project p1'
    );
  });

  it('shows the first five, and counts the rest', async () => {
    await office(
      projects(
        ...Array.from({ length: 8 }, (_, i) =>
          project(`p${i + 1}`, 'paused', {
            updatedAt: `2026-12-${String(i + 10).padStart(2, '0')}T10:00:00.000Z`,
          })
        )
      )
    );

    const check = await standing();
    expect(check?.status).toBe('ok');
    const lines = check?.message.split('\n') ?? [];
    expect(lines[0]).toBe('8 projects stand still');
    // The one that has waited longest is first
    expect(lines.slice(1, 6).map(line => line.split(' (')[0]?.trim())).toEqual([
      'Project p1',
      'Project p2',
      'Project p3',
      'Project p4',
      'Project p5',
    ]);
    expect(lines[6]).toBe('  and 3 more');
    expect(lines).toHaveLength(7);
    expect(check?.message).not.toContain('Project p6');
  });

  it('says so in one line when nothing stands still', async () => {
    await office(
      projects(project('p1', 'executing'), project('p2', 'planning'))
    );

    expect(await standing()).toEqual({
      name: 'projects standing still',
      status: 'ok',
      message: 'No project is paused, and none waits for you.',
    });
  });

  it("doesn't name projects that are completed, archived or cancelled", async () => {
    await office(async database => {
      await projects(
        project('done', 'completed'),
        project('put away', 'archived'),
        project('off', 'cancelled')
      )(database);
      for (const id of ['done', 'put away', 'off']) {
        await database.checkpoints.save(
          checkpoint(id, '2026-12-22T10:00:00.000Z')
        );
        await database.inbox.add('user', question(`m-${id}`, id));
      }
    });

    expect(await standing()).toEqual({
      name: 'projects standing still',
      status: 'ok',
      message: 'No project is paused, and none waits for you.',
    });
  });

  it('warns when the store can not be read', async () => {
    await office(async database => {
      await projects(project('p1', 'paused'))(database);
      await database.db.execute('DROP TABLE checkpoints');
    });

    const check = await standing();
    expect(check?.status).toBe('warn');
    expect(check?.message).toMatch(/^Can't be read: /);
  });

  it('changes nothing in the database', async () => {
    await office(async database => {
      await projects(
        project('p1', 'paused', { pauseReason: 'budget' }),
        project('p2', 'awaiting_plan_approval'),
        project('p3', 'executing')
      )(database);
      await database.checkpoints.save(
        checkpoint('p3', '2026-12-22T10:00:00.000Z')
      );
      await database.inbox.add('user', question('m1', 'p3'));
      await database.inbox.add(
        'user',
        notice('m2', 'p1', 'Budget reached: Project p1', 'project cost')
      );
    });
    const before = await rows();
    const beforeDigest = digest();

    const check = await standing();
    expect(check?.status).toBe('ok');
    // A project is named once, for what it waits for first
    expect(check?.message.split('\n')).toHaveLength(4);
    expect(await rows()).toBe(before);
    expect(digest()).toBe(beforeDigest);
  });
});
