import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { claimId, runBenchmark } from '../../src/benchmark/run';

describe('a run of the benchmark', () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'benchmark-run-'));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  it('takes a name that no other run has, also one still at work', () => {
    const dir = path.join(home, 'benchmarks');
    expect(claimId(dir, 'now-model')).toBe('now-model');
    expect(claimId(dir, 'now-model')).toBe('now-model-2');
    fs.writeFileSync(path.join(dir, 'now-model-3.json'), '{}');
    expect(claimId(dir, 'now-model')).toBe('now-model-4');
  });

  it('says that it can end a little over its limit, and asks first', async () => {
    const said: string[] = [];
    const asked: string[] = [];
    process.env['BENCHMARK_TEST_KEY'] = 'x';
    try {
      const done = await runBenchmark(
        {
          base: true,
          provider: 'openai',
          model: 'some-model',
          apiKeyEnv: 'BENCHMARK_TEST_KEY',
          price: { input_per_mtok: 1, output_per_mtok: 1 },
          maxCost: 2,
          tests: ['haiku'],
          rounds: 1,
        },
        {
          home,
          say: line => said.push(line),
          confirm: question => {
            asked.push(question);
            return Promise.resolve(false);
          },
        }
      );
      expect(done).toBeUndefined();
    } finally {
      delete process.env['BENCHMARK_TEST_KEY'];
    }
    expect(asked).toEqual(['spend about $2 at most on this benchmark']);
    expect(said.join('\n')).toContain(
      'It stops once it has cost $2, and can end a little over that'
    );
    expect(fs.existsSync(path.join(home, 'benchmarks'))).toBe(false);
  });
});
