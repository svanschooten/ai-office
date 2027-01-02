import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Lesson } from '@svanschooten/ai-office-core/config/lessons';
import type { Project } from '@svanschooten/ai-office-core/types';
import { LessonDrafter } from '@svanschooten/ai-office-daemon/agents/ceo/draft-lessons';
import { CallMeter } from '@svanschooten/ai-office-daemon/agents/base-agent';
import { HashEmbedder } from '@svanschooten/ai-office-daemon/runtime/hash-embedder';
import { OfficeDatabase } from '@svanschooten/ai-office-daemon/store/office-database';
import {
  FakeBackend,
  fakeBackend,
} from '../../../../../tests/helpers/fake-backend';

const NOW = '2026-12-22T12:00:00.000Z';
const COPY = "Sort a copy of an array, not the caller's own.";

describe('LessonDrafter', () => {
  let database: OfficeDatabase;
  let backend: FakeBackend;
  let project: Project;
  let settings: { enabled: boolean; backend?: string; model?: string };
  let existing: Lesson[];
  /** Whether the office is one where all follow the CEO's model. */
  let follows = false;
  /** The models that run on your own computers. */
  let local: string[] = [];
  const emit = vi.fn();
  const embed = vi.fn();
  let answer: object[];
  /** Projects whose text may go to the lead's model only. */
  let kept: string[];

  const drafter = () =>
    new LessonDrafter({
      database,
      project: id => (id === 'p1' ? project : undefined),
      settings: () => ({ max_per_position: 10, ...settings }),
      ceo: () => ({ backend: 'fake', model: 'ceo' }),
      isLocal: ({ model }) => local.includes(model),
      followsCeo: () => follows,
      lessons: { list: () => existing },
      models: backend.models,
      embeddings: { embed },
      events: { emit } as never,
      callModel: async (call, { validate }) => {
        const result = await call(undefined, new CallMeter());
        expect(validate?.(result)).toBeUndefined();
        return result;
      },
      mayUse: (id, { model }) => !kept.includes(id) || model === 'own',
      beforeStep: async () => undefined,
      maxTokensPerCall: () => undefined,
    });

  /** A task of the project, as the board stores it. */
  const task = (id: string, status: 'done' | 'cancelled') =>
    database.tasks.save({
      id,
      projectId: 'p1',
      title: `Task ${id}`,
      description: '',
      status,
      dependsOn: [],
      definitionOfDone: 'done',
      createdBy: 'pm',
      createdAt: NOW,
      updatedAt: NOW,
    });
  const review = (taskId: string, note: string, checkId?: string) =>
    database.lessonProposals.addReview({
      projectId: 'p1',
      taskId,
      position: 'coder',
      note,
      checkId,
    });
  const entry = (lesson: string, more: object = {}) => ({
    review: 'R1',
    closest: 'none',
    decision: 'new',
    lesson,
    ...more,
  });
  const prompt = () => backend.requests.at(-1)!.messages;
  const proposals = () => database.lessonProposals.list();

  beforeEach(async () => {
    database = new OfficeDatabase(':memory:');
    await database.initializeSchema();
    project = {
      id: 'p1',
      name: 'Shop',
      description: 'A shop',
      rootDirectory: '/shop',
      status: 'completed',
      createdAt: NOW,
      updatedAt: NOW,
    };
    await database.projects.save(project);
    settings = { enabled: true, backend: 'fake', model: 'small' };
    existing = [];
    answer = [];
    kept = [];
    emit.mockReset().mockResolvedValue(undefined);
    const hash = new HashEmbedder();
    embed.mockReset().mockImplementation((text: string) => hash.embed(text));
    backend = await fakeBackend();
    backend.reply = () => ({
      text: '',
      tool: { name: 'propose_lessons', arguments: { lessons: answer } },
    });
  });
  afterEach(async () => {
    await backend.close();
    await database.close();
  });

  it('keeps a draft as a proposal, tells the user, and drafts it once', async () => {
    await task('T1', 'done');
    await review('T1', 'It sorts the list it is given. Sort a copy.');
    answer = [entry(COPY)];

    await drafter().draft('p1');
    await drafter().draft('p1');

    expect(backend.requests).toHaveLength(1);
    expect(prompt()).toContain('Sort a copy.');
    expect(await proposals()).toMatchObject([
      {
        position: 'coder',
        text: COPY,
        taskId: 'T1',
        review: 'It sorts the list it is given. Sort a copy.',
        status: 'proposed',
      },
    ]);
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'lesson.proposed' })
    );
    const inbox = await database.getInbox();
    expect(inbox.map(m => m.subject)).toEqual(['A lesson drafted from Shop']);
  });

  it.each([
    ["the CEO's", true, 'ceo', []],
    ["the lead manager's, in an office from before 0.9.0", false, 'own', []],
    ["a local lead's, not a CEO's elsewhere", true, 'own', ['own']],
  ])('drafts with %s model when none is chosen', async (_, now, model, on) => {
    follows = now;
    local = on;
    settings = { enabled: true };
    await database.workers.saveConfig({
      id: 'worker-pm',
      name: 'Pat',
      position: 'project-manager',
      backend: 'fake',
      model: 'own',
      current_project: 'p1',
      role: 'project_manager',
    } as never);
    await task('T1', 'done');
    await review('T1', 'Sort a copy.');
    answer = [entry(COPY)];
    await drafter().draft('p1');
    expect(backend.requests.map(r => r.model)).toEqual([model]);
    follows = false;
    local = [];
  });

  it('calls no model without work that was mended', async () => {
    await task('T1', 'cancelled');
    await review('T1', 'Wrong.');
    await drafter().draft('p1');
    expect(backend.requests).toHaveLength(0);
    expect(await database.getInbox()).toEqual([]);
  });

  it("follows the project's own choice before the office's", () => {
    expect(drafter().wanted('p1')).toBe(true);
    project.draftLessons = false;
    expect(drafter().wanted('p1')).toBe(false);
    settings.enabled = false;
    expect(drafter().wanted('p1')).toBe(false);
    project.draftLessons = true;
    expect(drafter().wanted('p1')).toBe(true);
    expect(drafter().wanted('gone')).toBe(false);
  });

  it('gives the model only the last failure of a check', async () => {
    await task('T1', 'done');
    await review('T1', 'first output', 'tests');
    await review('T1', 'second output', 'tests');
    await drafter().draft('p1');
    expect(prompt()).toContain('the check tests failed');
    expect(prompt()).toContain('second output');
    expect(prompt()).not.toContain('first output');
  });

  it('leaves out what names no review, or asks for nothing', async () => {
    await task('T1', 'done');
    await review('T1', 'Wrong.');
    answer = [
      entry('From nowhere.', { review: 'R9' }),
      entry('Covered.', { decision: 'covered', closest: 'L1' }),
      entry(''),
    ];
    await drafter().draft('p1');
    expect(await proposals()).toEqual([]);
    expect(await database.getInbox()).toEqual([]);
  });

  it('names the lesson a draft changes, or is much like', async () => {
    const lesson = (id: string, text: string): Lesson => ({
      id,
      position: 'coder',
      text,
      level: 'user',
      file: 'lessons.md',
      used: true,
    });
    existing = [
      lesson('aaaa', 'Quote values that hold a comma.'),
      lesson('bbbb', COPY),
    ];
    await task('T1', 'done');
    await review('T1', 'Wrong.');
    answer = [
      entry('Quote values that hold a comma or a quote.', {
        decision: 'change',
        closest: 'L1',
      }),
      entry("Return a copy of an array, not the caller's own."),
    ];
    await drafter().draft('p1');
    const [changed, alike] = await proposals().then(all =>
      all.sort((a, b) => b.text.localeCompare(a.text)).reverse()
    );
    expect(changed!.replaces).toEqual({
      id: 'aaaa',
      text: 'Quote values that hold a comma.',
    });
    expect(changed!.similar).toBeUndefined();
    expect(alike!.similar).toEqual({ id: 'bbbb', text: COPY });
  });

  it('drafts nothing when no model may read the project', async () => {
    await task('T1', 'done');
    await review('T1', 'Sort a copy.');
    answer = [entry(COPY)];
    kept = ['p1'];
    await drafter().draft('p1');
    expect(backend.requests).toEqual([]);
    expect(await proposals()).toEqual([]);
  });

  describe('with a lesson the user turned down', () => {
    beforeEach(async () => {
      // From a project that was deleted since
      await database.events.append({
        type: 'lesson.rejected',
        actor: 'api',
        projectId: 'gone',
        data: {
          proposalId: 'x',
          position: 'coder',
          text: 'Write a comment above every function.',
        },
      });
      await task('T1', 'done');
      await review('T1', 'No comments again.');
      answer = [entry('Write a comment above each function.')];
    });

    it('drops one much like it, and records that', async () => {
      await drafter().draft('p1');
      expect(prompt()).toContain('X1 (coder): Write a comment above every');
      expect(await proposals()).toEqual([]);
      expect(emit.mock.calls.map(([e]) => e.type)).toEqual(['lesson.dropped']);
    });

    it('keeps it from a model that may not read its project', async () => {
      kept = ['gone'];
      await drafter().draft('p1');
      expect(prompt()).not.toContain('Write a comment');
      // Compared on this computer
      expect(await proposals()).toEqual([]);
    });

    it('leaves it to the user when they can not be compared', async () => {
      embed.mockRejectedValue(new Error('no model'));
      await drafter().draft('p1');
      expect(await proposals()).toHaveLength(1);
    });
  });

  it('treats a lesson the user removed as turned down, unless it is back', async () => {
    const removed = (text: string, projectId?: string) =>
      database.events.append({
        type: 'lesson.changed',
        actor: 'api',
        projectId,
        data: {
          action: 'removed',
          lessonId: 'x',
          position: 'coder',
          text,
          was: [],
        },
      });
    await removed('Write a comment above every function.');
    await removed('Only in this project.', 'p1');
    await removed('Only in another project.', 'p2');
    await removed(COPY);
    existing = [
      {
        id: 'bbbb',
        position: 'coder',
        text: COPY,
        level: 'user',
        file: 'lessons.md',
        used: true,
      },
    ];
    await task('T1', 'done');
    await review('T1', 'No comments.');
    answer = [entry('Write a comment above each function.')];
    await drafter().draft('p1');
    expect(prompt()).toContain('X1 (coder): Write a comment above every');
    expect(prompt()).toContain('X2 (coder): Only in this project.');
    expect(prompt()).not.toContain('X3');
    expect(await proposals()).toEqual([]);
  });
});
