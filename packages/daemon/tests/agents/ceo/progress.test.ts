import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@svanschooten/ai-office-core/tasks';
import type { Project } from '@svanschooten/ai-office-core/types';
import type {
  Message,
  StoredMessage,
} from '@svanschooten/ai-office-core/message';
import type { Office } from '../../../src/agents/office';
import {
  officeProgress,
  projectProgress,
} from '../../../src/agents/ceo/progress';
import {
  createTestCEO,
  createTestOffice,
} from '../../../../../tests/helpers/office';

const now = new Date().toISOString();

function project(fields: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    name: 'Intervals',
    description: 'A library, with unit tests',
    rootDirectory: '/tmp/ai-office-no-such-folder',
    status: 'executing',
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
}

function task(id: string, fields: Partial<Task> = {}): Task {
  return {
    id,
    projectId: 'p1',
    title: `Title of ${id}`,
    description: '',
    status: 'todo',
    dependsOn: [],
    definitionOfDone: 'It works',
    createdBy: 'pm',
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
}

describe('the progress the CEO answers from', () => {
  it('tells what each task is at, open ones first', () => {
    const text = projectProgress(
      project(),
      [
        task('T1', { status: 'done', owner: 'w1', note: 'It is\nin src.' }),
        task('T2', { status: 'cancelled' }),
        task('T3', { dependsOn: ['T1', 'T4'] }),
        task('T4', {
          status: 'review',
          owner: 'w1',
          checkRun: {
            at: now,
            bounces: 3,
            results: [
              {
                id: 'tests',
                command: 'npm test',
                required: true,
                outcome: 'failed',
                exitCode: 1,
                output: 'a long log',
              },
            ],
          },
        }),
      ],
      () => 'Ada'
    );

    expect(text).toContain('Intervals (p1): its team is at work');
    expect(text.slice(text.indexOf('Its task board'))).toBe(
      [
        'Its task board now, with 1 of 3 tasks done:',
        '- T3 Title of T3: not started, waits for T4 (owner: nobody)',
        '- T4 Title of T4: handed in, not accepted yet (owner: Ada)',
        '  Checks: tests (`npm test`): failed, exit code 1',
        '- T1 Title of T1: done (owner: Ada)',
        '  Last note: It is in src.',
        '- T2 Title of T2: cancelled, will not be done (owner: nobody)',
      ].join('\n')
    );
  });

  it('says so when there are no tasks', () => {
    const text = projectProgress(
      project({ status: 'awaiting_plan_approval' }),
      []
    );
    expect(text).toContain('waits for the user to approve it in the inbox');
    expect(text).toContain('with no tasks on its board.');
  });

  it('stays short on a large board and in a busy office', () => {
    const tasks = Array.from({ length: 45 }, (_, i) =>
      task(`T${i + 1}`, { note: 'x'.repeat(5000) })
    );
    const text = projectProgress(project(), tasks);
    expect(text).toContain('- and 5 more tasks');
    expect(text.length).toBeLessThan(20_000);

    const many = Array.from({ length: 21 }, (_, i) => ({
      project: project({ id: `p${i}` }),
      tasks: [],
    }));
    const overview = officeProgress(many);
    expect(overview).toContain('- and 1 older project');
    expect(overview).toContain('(p20)');
    expect(overview).not.toContain('(p0)');
    expect(officeProgress([])).toBe('The office has no open projects now.');
  });
});

describe('asking the CEO how it goes', () => {
  let office: Office;

  beforeEach(async () => {
    office = createTestOffice();
    await office.initialize();
    await office.addProject(project());
    await office.addProject(project({ id: 'p2', name: 'Blog' }));
    await office.addProject(
      project({ id: 'p3', name: 'Old', status: 'completed' })
    );
    await office.addProject(
      project({ id: 'p4', name: 'Shop', status: 'failed' })
    );
    await office.getDatabase().tasks.save(task('T1', { status: 'blocked' }));
  });

  afterEach(() => office.getDatabase().close());

  /** What the model is asked when this reaches the CEO. */
  const asked = async (fields: Partial<StoredMessage>): Promise<string> => {
    const ceo = createTestCEO(office);
    const generate = vi.fn().mockResolvedValue({ text: 'Fine' });
    (ceo as unknown as { mastraAgent: unknown }).mastraAgent = { generate };
    const received: Message[] = [];
    office.getMessageBus().register(fields.from!, async m => {
      received.push(m);
    });
    await ceo.runTurn({
      id: 'turn',
      task: {
        id: 'q1',
        seq: 1,
        to: 'ceo',
        intent: 'request',
        lane: 'task',
        subject: 'Question',
        markdown: 'How is it going?',
        threadId: 'q1',
        status: 'reserved',
        attempts: 0,
        availableAt: now,
        createdAt: now,
        updatedAt: now,
        ...fields,
      } as StoredMessage,
      mail: [],
      questions: {},
    });
    await vi.waitFor(() => expect(received).toHaveLength(1));
    return String(generate.mock.calls[0]![0][0]);
  };

  it('shows it the board of the project', async () => {
    const prompt = await asked({ from: 'user', projectId: 'p1' });
    expect(prompt).toContain('T1 Title of T1: blocked, not finished');
    expect(prompt).toContain("say that you don't know");
    expect(prompt).not.toContain('Blog');
  });

  it('shows it every open project when the user names none', async () => {
    const prompt = await asked({ from: 'user' });
    expect(prompt).toContain(
      'Intervals (p1): its team is at work; 0 of 1 task done'
    );
    expect(prompt).toContain(
      'Blog (p2): its team is at work; no tasks on its board'
    );
    expect(prompt).toContain('Shop (p4): failed; nobody works on it');
    expect(prompt).not.toContain('Old');
  });

  it('tells a worker nothing of other projects', async () => {
    const prompt = await asked({ from: 'worker:w1' });
    expect(prompt).toContain('No project is linked to this request.');
    expect(prompt).not.toContain('Intervals');
  });
});
