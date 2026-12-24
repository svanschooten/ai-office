import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { chunkMarkdown, splitText } from '../../src/runtime/doc-chunker';
import { SyncEngine, isIgnored } from '../../src/runtime/sync-engine';
import { EmbeddingService } from '../../src/runtime/embedding-service';
import { createSearchWikiTool } from '../../src/tools/builtin/wikiTools';
import { OfficeDatabase } from '../../src/store/office-database';

/** Stands in for a model: a text points where its marker words are. */
const WORDS = ['alpha', 'bravo', 'charlie', 'zebra'];
const embed = vi.fn(async (text: string) =>
  WORDS.map(w => (text.toLowerCase().includes(w) ? 1 : 0.01))
);

describe('markdown chunking', () => {
  it('splits by heading and keeps the heading path', () => {
    const chunks = chunkMarkdown(
      'Intro\n# Guide\n## Setup\nInstall it\n```\n# not a heading\n```\n## Use\nRun it\n# Other\nDone\n'
    );

    expect(chunks).toEqual([
      { heading: '', text: 'Intro' },
      {
        heading: 'Guide > Setup',
        text: 'Install it\n```\n# not a heading\n```',
      },
      { heading: 'Guide > Use', text: 'Run it' },
      { heading: 'Other', text: 'Done' },
    ]);
    expect(chunkMarkdown('# Only a title')).toEqual([
      { heading: 'Only a title', text: 'Only a title' },
    ]);
    expect(chunkMarkdown('')).toEqual([]);
  });

  it('splits long sections into overlapping parts', () => {
    const words = Array.from({ length: 400 }, (_, i) => `word${i}`);
    const parts = splitText(words.join(' '), 300, 60);

    expect(parts.length).toBeGreaterThan(5);
    expect(Math.max(...parts.map(p => p.length))).toBeLessThanOrEqual(300);
    // Every word is whole and none is lost
    const seen = new Set(parts.flatMap(p => p.split(' ')));
    expect([...seen].sort()).toEqual([...words].sort());
    expect(parts[1]!.split(' ')[0]).toBe(
      parts[0]!.split(' ').find(w => w === parts[1]!.split(' ')[0])
    );
  });

  it('cuts text without any boundary', () => {
    const parts = splitText('x'.repeat(1000), 300, 60);
    expect(parts.every(p => p.length <= 300)).toBe(true);
    expect(parts.join('').length).toBeGreaterThanOrEqual(1000);
  });
});

describe('project wiki', () => {
  let root: string;
  let database: OfficeDatabase;
  let engine: SyncEngine;

  beforeEach(async () => {
    embed.mockClear();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-wiki-'));
    database = new OfficeDatabase(':memory:');
    await database.initializeSchema();
    engine = new SyncEngine(root, database.docs, { embed });
  });

  afterEach(async () => {
    await engine.stop();
    await database.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const write = (file: string, content: string) => {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };
  const search = async (query: string) =>
    (await createSearchWikiTool(root, { embed }, database.docs).execute!(
      { query, limit: 3 },
      {} as any
    )) as { file: string; heading: string; snippet: string }[];
  /** Searchable within five seconds. */
  const found = (query: string, file: string) =>
    vi.waitFor(async () => expect((await search(query))[0]?.file).toBe(file), {
      timeout: 5000,
      interval: 100,
    });

  it('finds files written while it runs, also in new folders', async () => {
    await engine.start();

    write('.ai-office/wiki.md', '# Wiki\nalpha');
    await found('alpha', '.ai-office/wiki.md');
    write('.ai-office/notes/worker-1.md', '# Notes\nbravo');
    await found('bravo', '.ai-office/notes/worker-1.md');
    write('docs/report.md', '# Report\ncharlie');
    await found('charlie', 'docs/report.md');

    fs.rmSync(path.join(root, 'docs', 'report.md'));
    await vi.waitFor(
      async () =>
        expect((await search('charlie')).map(r => r.file)).not.toContain(
          'docs/report.md'
        ),
      { timeout: 5000 }
    );
  });

  it('keeps to the file cap for files added while it runs', async () => {
    await engine.stop();
    write('one.md', '# One\nalpha');
    engine = new SyncEngine(root, database.docs, { embed }, { maxFiles: 2 });
    await engine.start();

    write('two.md', '# Two\nbravo');
    await found('bravo', 'two.md');
    write('three.md', '# Three\ncharlie');
    // A change to a file in the index still counts
    write('one.md', '# One\ndelta');
    await found('delta', 'one.md');
    expect((await database.docs.listPaths(root)).sort()).toEqual(
      [path.join(root, 'one.md'), path.join(root, 'two.md')].sort()
    );

    // Room again once one is gone
    fs.rmSync(path.join(root, 'two.md'));
    await vi.waitFor(
      async () =>
        expect(await database.docs.listPaths(root)).toEqual([
          path.join(root, 'one.md'),
        ]),
      { timeout: 5000 }
    );
    write('four.md', '# Four\necho');
    await found('echo', 'four.md');
  }, 20_000);

  it('returns the section that matches, deep in a long document', async () => {
    const filler = Array.from(
      { length: 30 },
      (_, i) => `## Part ${i}\n${'alpha text. '.repeat(50)}`
    ).join('\n');
    write('long.md', `# Long\n${filler}\n## Last words\nzebra\n`);
    await engine.start();

    const [hit] = await search('zebra');

    expect(hit).toMatchObject({ heading: 'Long > Last words' });
    expect(hit!.snippet).toBe('zebra');
  });

  it('embeds only the sections that changed', async () => {
    write('a.md', '# A\n## One\nalpha\n## Two\nbravo\n');
    await engine.start();
    expect(embed).toHaveBeenCalledTimes(2);
    embed.mockClear();

    write('a.md', '# A\n## One\nalpha\n## Two\ncharlie\n');

    await vi.waitFor(() => expect(embed).toHaveBeenCalled(), {
      timeout: 5000,
    });
    await found('charlie', 'a.md');
    expect(embed.mock.calls.filter(c => c[0].startsWith('A > One'))).toEqual(
      []
    );
  });

  it('leaves out dotfiles, dependencies and links out of the project', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-out-'));
    fs.writeFileSync(path.join(outside, 'secret.md'), 'zebra');
    fs.symlinkSync(outside, path.join(root, 'linked'));
    fs.symlinkSync(path.join(outside, 'secret.md'), path.join(root, 'l.md'));
    write('node_modules/pkg/readme.md', 'alpha');
    write('.git/info.md', 'alpha');
    write('.ai-office/.draft.md', 'alpha');
    write('kept.md', 'bravo');

    await engine.start();

    expect(await database.docs.listPaths(root)).toEqual([
      path.join(root, 'kept.md'),
    ]);
    fs.rmSync(outside, { recursive: true, force: true });
    expect(isIgnored('.ai-office/notes/a.md')).toBe(false);
    expect(isIgnored('.ai-office/.hidden.md')).toBe(true);
  });
});

describe('embedding worker thread', () => {
  let dir: string;
  let service: EmbeddingService;

  /** A worker that speaks the protocol without a model. */
  const script = (body: string) => {
    const file = path.join(dir, 'worker.js');
    fs.writeFileSync(
      file,
      `const { parentPort, threadId, workerData } = require('worker_threads');
       parentPort.on('message', m => { ${body} });`
    );
    return file;
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-embed-'));
  });

  afterEach(async () => {
    await service.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('answers from another thread, matching replies to requests', async () => {
    service = new EmbeddingService(
      'test/model',
      script(
        `setTimeout(() => parentPort.postMessage({ id: m.id,
           vector: [m.text.length, threadId, workerData.model.length] }),
           m.text === 'slow' ? 30 : 0);`
      )
    );

    const [slow, fast] = await Promise.all([
      service.embed('slow'),
      service.embed('ab'),
    ]);

    expect(slow[0]).toBe(4);
    expect(fast[0]).toBe(2);
    expect(slow[1]).toBeGreaterThan(0);
    expect(fast[2]).toBe('test/model'.length);
  });

  it('says once that the model can not be loaded, and when it is', async () => {
    const told: string[] = [];
    service = new EmbeddingService(
      'm',
      script(
        `parentPort.postMessage(m.text === 'good'
           ? { id: m.id, vector: [1] }
           : { id: m.id, error: m.text, unloadable: m.text !== 'bad text' });`
      ),
      {
        onUnloadable: error => told.push(error),
        onWorking: () => told.push('working'),
      }
    );

    for (const text of ['bad text', 'no model', 'still none']) {
      await expect(service.embed(text)).rejects.toThrow(text);
    }

    expect(told).toEqual(['no model']);

    await service.embed('good');
    await service.embed('good');
    expect(told).toEqual(['no model', 'working']);
  });

  it('reports errors, and starts a new thread after a crash', async () => {
    service = new EmbeddingService(
      'm',
      script(
        `if (m.text === 'crash') process.exit(3);
         parentPort.postMessage(m.text === 'bad'
           ? { id: m.id, error: 'no model' }
           : { id: m.id, vector: [1] });`
      )
    );

    await expect(service.embed('bad')).rejects.toThrow('no model');
    await expect(service.embed('crash')).rejects.toThrow('exit 3');
    await expect(service.embed('again')).resolves.toEqual([1]);
    await service.close();
    await expect(service.embed('late')).rejects.toThrow('closed');
  });
});
