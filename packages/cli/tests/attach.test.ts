/** `--attach` and `attachment`: what is read, sent and thrown away again. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MAX_ATTACHMENT_BYTES } from '@svanschooten/ai-office-core/attachments';
import { runCli } from '../../../tests/helpers/cli';
import { stubApi, type StubApi } from '../../../tests/helpers/stub-api';
import { EXIT } from '../src/errors';

const refused = (message: string) => ({
  status: 400,
  body: { error: { code: 'validation_error', message } },
});

describe('attaching files', () => {
  let dir: string;
  let api: StubApi;
  let fail: 'second upload' | 'send' | undefined;
  let uploads: number;
  let listed: unknown[];
  let asked: string[];

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-attach-'));
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one');
    fs.writeFileSync(path.join(dir, 'b.txt'), 'two');
    fail = undefined;
    uploads = 0;
    listed = [];
    asked = [];
    api = await stubApi((route, query) => {
      if (route === 'POST /uploads') {
        asked.push(query.toString());
        uploads++;
        if (fail === 'second upload' && uploads === 2) return refused('No');
        return {
          status: 201,
          body: { id: `f${uploads}`, warnings: ['Too\u001b[2J large'] },
        };
      }
      if (route === 'POST /jobs') {
        return fail === 'send'
          ? refused('Busy')
          : { status: 201, body: { id: 'job-1', name: 'Sum' } };
      }
      if (route.startsWith('GET /projects/') && route.endsWith('attachments')) {
        return { body: { items: listed } };
      }
      return { body: { success: true } };
    });
  });
  afterEach(async () => {
    await api.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const run = (...args: string[]) =>
    runCli(args, { home: dir, cwd: dir, env: api.env });
  const start = (...files: string[]) =>
    run('job', 'start', 'Sum', ...files.flatMap(f => ['--attach', f]));
  const deleted = () => api.asked.filter(a => a.startsWith('DELETE'));

  it('uploads each file, then names them in what it sends', async () => {
    const result = await start('a.txt', 'b.txt');
    expect(result.code).toBe(EXIT.ok);
    expect(api.asked.slice(0, 2)).toEqual([
      'POST /uploads one',
      'POST /uploads two',
    ]);
    expect(api.asked[2]).toContain('"files":["f1","f2"]');
    // A warning can't move the cursor or clear the screen
    expect(result.err).toContain('Warning: Too');
    expect(result.err).not.toContain('\u001b[2J');
    expect(deleted()).toEqual([]);
  });

  it('says to whom a message goes, so that the warnings fit', async () => {
    await run(
      ...['message', 'send', 'worker:Ada', 'See this', '--project', 'p1'],
      ...['--attach', 'a.txt']
    );
    expect(asked).toEqual([
      'for=message&project=p1&to=worker%3AAda&name=a.txt',
    ]);
  });

  it('sends nothing when one of them can not be read', async () => {
    const large = path.join(dir, 'large.txt');
    fs.writeFileSync(large, '');
    fs.truncateSync(large, MAX_ATTACHMENT_BYTES + 1);
    for (const [files, said] of [
      [['a.txt', 'gone.txt'], 'gone.txt is not a file'],
      [['a.txt', '.'], '. is not a file'],
      [['a.txt', 'large.txt'], 'larger than 10 MB'],
      [Array<string>(11).fill('a.txt'), 'at most 10 files'],
    ] as const) {
      const result = await start(...files);
      expect(result.code).toBe(EXIT.usage);
      expect(result.err).toContain(said);
    }
    expect(api.asked).toEqual([]);
  });

  it('throws away what went up when the rest fails', async () => {
    fail = 'second upload';
    const one = await start('a.txt', 'b.txt');
    expect(one.code).not.toBe(EXIT.ok);
    expect(one.err).toContain('b.txt: No');
    expect(deleted()).toEqual(['DELETE /uploads/f1']);

    fail = 'send';
    api.asked.length = 0;
    expect((await start('a.txt')).code).not.toBe(EXIT.ok);
    expect(deleted()).toEqual(['DELETE /uploads/f3']);
  });

  it('lists what was sent to a project, and deletes one', async () => {
    expect((await run('attachment', 'list', 'p1')).out).toContain(
      'No photos or files were sent.'
    );
    listed = [
      {
        id: 'f1',
        name: 'a.txt',
        path: '.ai-office/attachments/a.txt',
        type: 'text/plain',
        bytes: 3,
        createdAt: '2027-01-02T10:00:00.000Z',
      },
    ];
    expect((await run('attachment', 'list', 'p1')).out).toContain(
      '.ai-office/attachments/a.txt'
    );
    const result = await run('attachment', 'delete', 'f1', 'p1');
    expect(result.out).toContain('Deleted.');
    expect(api.asked).toContain('DELETE /projects/p1/attachments/f1');
  });
});
