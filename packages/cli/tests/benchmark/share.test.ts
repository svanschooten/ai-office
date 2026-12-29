import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { shareBenchmark } from '../../src/benchmark/share';

describe('sharing a result', () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-share-'));
    fs.mkdirSync(path.join(home, 'benchmarks'));
    fs.mkdirSync(path.join(home, 'published'));
    fs.writeFileSync(
      path.join(home, 'benchmarks/mine.json'),
      JSON.stringify({
        format: 2,
        id: 'mine',
        startedAt: '2026-12-29T10:00:00.000Z',
        office: { version: '0.5.0' },
        model: 'some-model',
        runs: 'local',
        settings: {},
        swap: { position: 'coder', model: 'other', against: 'my-base' },
        team: ['coder', 'billing-expert'].map(position => ({
          position,
          model: 'some-model',
          template: 'changed',
          hash: 'ab'.repeat(8),
        })),
        results: [
          {
            test: 'haiku',
            version: 1,
            round: 1,
            ended: 'completed',
            checks: { passed: 5, total: 5, failed: [] },
            seconds: 60,
            tokens: { input: 1, cached: 0, output: 1 },
            toolCalls: { total: 1, failed: 0 },
          },
        ],
      })
    );
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it('shows all that is shared, and sends nothing', () => {
    const { published, text } = shareBenchmark('mine', home, null);
    const all = text.join('\n');
    expect(all).toContain('"model": "some-model"');
    expect(all).toContain('shared by name: billing-expert.');
    expect(all).toContain('ai-office benchmark share my-base');
    expect(all).toContain('Nothing was sent.');
    expect(published).toBeUndefined();
  });

  it('puts it with the published ones in the source', () => {
    const folder = path.join(home, 'published');
    const { published } = shareBenchmark('mine', home, folder);
    expect(published).toBe(path.join(folder, 'mine.json'));
    expect(fs.existsSync(published!)).toBe(true);
  });

  it('names the results there are', () => {
    expect(() => shareBenchmark('nope', home, null)).toThrow(
      /there are: mine/i
    );
  });
});
