/** What the office remembers of the user, and who gets it (ADR-034). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  loadOfficeConfig,
  type OfficeConfig,
} from '@svanschooten/ai-office-core/config';
import { MAX_FACTS } from '@svanschooten/ai-office-core/memory';
import { createOffice, type OfficeApp } from '../../../src/composition';
import { ExecutionService } from '../../../src/runtime/execution/service';
import { stubEmbedder } from '../../../../../tests/helpers/office';
import { eventually } from '../../../../../tests/helpers/eventually';
import {
  fakeBackend,
  type FakeBackend,
  type FakeReply,
} from '../../../../../tests/helpers/fake-backend';

const FACT = 'I write British English';
const ANALYSIS = {
  formal_name: 'Site',
  details: 'A small site',
  subprojects: [],
  team_composition: [{ position_id: 'coder', count: 1, reason: 'code' }],
  complexity_estimate: 'low',
};
const call = (name: string, args: Record<string, unknown>): FakeReply => ({
  text: '',
  tool: { name, arguments: args },
});

describe('what the office remembers of the user', { timeout: 30_000 }, () => {
  let base: string;
  let config: OfficeConfig;
  let backend: FakeBackend;
  let app: OfficeApp;
  /** What each model call was sent: the analysis', and the workers'. */
  let analyses: string[];
  let turns: string[];
  let script: FakeReply[];

  const boot = async () => {
    const { models } = backend;
    app = await createOffice(config, {
      executionFactory: settings =>
        new ExecutionService({ ...settings, runner: 'none' }),
      embeddings: stubEmbedder,
      models,
    });
    await app.start();
  };
  const folder = (name: string) => {
    const root = path.join(base, name);
    fs.mkdirSync(root);
    return root;
  };
  const status = (id: string, wanted: string) =>
    eventually(() => expect(app.office.getProject(id)?.status).toBe(wanted));
  const job = (name: string, more: Record<string, unknown> = {}) =>
    app.ceo.jobs.start({
      description: 'Add it all up',
      rootDirectory: folder(name),
      ...more,
    });
  const memory = () => app.ceo.memory;

  beforeEach(async () => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-memory-'));
    config = loadOfficeConfig({ home: path.join(base, 'office'), env: {} });
    config.server.port = 0;
    backend = await fakeBackend();
    analyses = [];
    turns = [];
    script = [];
    backend.reply = request => {
      const sent = JSON.stringify(request);
      if (request.messages.includes('Available positions you can use')) {
        analyses.push(sent);
        return { text: JSON.stringify(ANALYSIS) };
      }
      turns.push(sent);
      return script.shift() ?? { text: 'noted' };
    };
    await boot();
  }, 30_000);

  afterEach(async () => {
    await app.stop().catch(() => undefined);
    await backend.close();
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('keeps facts, in one line each, over a restart', async () => {
    const fact = await memory().add('  I write\nBritish   English ');
    expect(fact).toMatchObject({ id: 'M1', text: FACT });
    await expect(memory().add('i write british english')).rejects.toThrow(
      'remembers that already: M1'
    );
    await expect(memory().add(' \n ')).rejects.toThrow('must say something');
    await expect(memory().add('x'.repeat(301))).rejects.toThrow('this is 301');
    // Its own text is no double
    await memory().edit('M1', 'I WRITE British English');
    await app.stop();
    await boot();
    expect((await memory().list()).map(f => f.text)).toEqual([
      'I WRITE British English',
    ]);
    await memory().remove('M1');
    expect(await memory().list()).toEqual([]);
    // An id is never another fact's
    expect((await memory().add(FACT)).id).toBe('M2');
    await expect(memory().remove('M1')).rejects.toThrow('M1');
    await expect(memory().edit('nonsense', 'x')).rejects.toThrow('nonsense');
  });

  it('has a limit, also for many at once', async () => {
    const added = await Promise.allSettled(
      Array.from({ length: MAX_FACTS + 5 }, (_, i) => memory().add(`Fact ${i}`))
    );
    expect(added.filter(a => a.status === 'fulfilled')).toHaveLength(MAX_FACTS);
    expect(await memory().list()).toHaveLength(MAX_FACTS);
    await expect(memory().add('One more')).rejects.toThrow('Remove one');
  });

  it('leaves no text in the event log', async () => {
    const { id } = await memory().add(FACT);
    await memory().edit(id, `${FACT}, always`);
    await memory().remove(id);
    const { events } = app.office.getDatabase();
    const all = await events.list({ limit: 1000 });
    expect(
      all.filter(e => e.type === 'memory.changed').map(e => e.data)
    ).toEqual(
      ['added', 'edited', 'removed'].map(action => ({ action, factId: id }))
    );
    expect(JSON.stringify(all)).not.toContain('British');
  });

  it('leaves no text in the files of the office', async () => {
    const home = path.join(base, 'office');
    const found = (text: string) =>
      fs
        .readdirSync(home, { recursive: true, encoding: 'utf8' })
        .filter(file => {
          const full = path.join(home, file);
          return (
            fs.statSync(full).isFile() && fs.readFileSync(full).includes(text)
          );
        });
    const { id } = await memory().add('Remembered at first');
    for (let i = 0; i < 9; i++)
      await memory().add(`${i} ${'other '.repeat(40)}`);
    expect(found('Remembered at first')).not.toEqual([]);
    await memory().edit(id, 'Remembered instead');
    expect(found('Remembered at first')).toEqual([]);
    await memory().remove(id);
    expect(found('Remembered instead')).toEqual([]);
    await app.stop();
    expect(found('Remembered')).toEqual([]);
  });

  it('goes to the CEO and to a worker, and not when left out', async () => {
    await memory().add(FACT);
    const submit = (name: string, withoutMemory?: boolean) =>
      app.ceo.projects.submitProject({
        description: 'Make a site',
        rootDirectory: folder(name),
        withoutMemory,
      });
    const told = await submit('told');
    await status(told.projectId, 'proposed');
    const left = await submit('left', true);
    await status(left.projectId, 'proposed');
    expect(analyses.map(a => a.includes(FACT))).toEqual([true, false]);

    script = [call('task_start', { task_id: 'T1' })];
    await job('one');
    await eventually(() => expect(turns.length).toBeGreaterThan(1));
    expect(turns.every(t => t.includes(FACT))).toBe(true);
    turns.length = 0;
    const quiet = await job('two', { withoutMemory: true });
    await eventually(() => expect(turns.length).toBeGreaterThan(0));
    expect(app.office.getProject(quiet.id)?.withoutMemory).toBe(true);
  });

  it('sends no removed fact when a worker can not be set up again', async () => {
    const { id } = await memory().add(FACT);
    script = [
      call('task_start', { task_id: 'T1' }),
      call('task_block', { task_id: 'T1', reason: 'Which year?' }),
    ];
    const { id: project } = await job('sums');
    const [worker] = await eventually(() => {
      const all = [...app.office.getActiveWorkers().values()];
      expect(turns.length).toBeGreaterThan(1);
      expect(app.ceo.getStatus().scheduler.running).toEqual([]);
      return all;
    });
    await memory().remove(id);
    turns.length = 0;

    // A template that fails: it goes on from the old one, without the fact
    const good = worker!.getPosition();
    const bad = { ...good, system_prompt: 'Bad {{#x}} prompt' };
    await worker!.reload(bad, 'bad');
    script = [call('task_block', { task_id: 'T1', reason: 'Which month?' })];
    await app.ceo.jobs.goOn(project, { note: 'The last' });
    await eventually(() => expect(turns.length).toBeGreaterThan(0));
    expect(turns.some(t => t.includes(FACT))).toBe(false);
  });

  it('follows a change from the next turn on, and is stored in no message', async () => {
    const { id } = await memory().add(FACT);
    script = [
      call('task_start', { task_id: 'T1' }),
      call('task_block', { task_id: 'T1', reason: 'Which year?' }),
    ];
    const { id: project } = await job('sums');
    const idle = () =>
      eventually(async () => {
        const [task] = await app.ceo.board.list(project);
        expect(task?.status).toBe('blocked');
        expect(app.ceo.getStatus().scheduler.running).toEqual([]);
      });
    await idle();
    expect(turns.at(-1)).toContain(FACT);

    await memory().edit(id, 'I write French');
    turns.length = 0;
    script = [call('task_block', { task_id: 'T1', reason: 'Which month?' })];
    await app.ceo.jobs.goOn(project, { note: 'The last' });
    await eventually(() => expect(turns.length).toBeGreaterThan(0));
    await idle();
    expect(turns.every(t => t.includes('I write French'))).toBe(true);
    expect(turns.some(t => t.includes(FACT))).toBe(false);

    await app.ceo.projects.updateProject(project, { withoutMemory: true });
    turns.length = 0;
    await app.ceo.jobs.goOn(project, { note: 'May' });
    await eventually(() => expect(turns.length).toBeGreaterThan(0));
    expect(turns.some(t => t.includes('I write French'))).toBe(false);

    const { db } = app.office.getDatabase();
    for (const table of ['messages', 'events']) {
      const { rows } = await db.execute(`SELECT * FROM ${table}`);
      expect(JSON.stringify(rows)).not.toContain('I write');
    }
  });
});
