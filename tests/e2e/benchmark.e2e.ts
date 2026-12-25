import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runProject, stopOffices, withOffice } from '../benchmark/run-project';
import { BENCHMARK } from '../benchmark/tests';

const nothing = () => Promise.resolve({ ok: false, out: '' });

describe('a project of the benchmark', () => {
  const haiku = BENCHMARK.find(project => project.test === 'haiku')!;
  let folder: string;
  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-benchmark-'));
  });
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  const run = (scenario: string[], minutes: number) => {
    const said: string[] = [];
    return runProject(haiku, {
      round: 1,
      office: { scenario },
      run: { node: nothing, script: nothing },
      runner: 'disabled',
      priced: false,
      minutes,
      folder,
      say: line => said.push(line),
    }).then(outcome => ({ ...outcome, said }));
  };

  it('answers what the team asks, and measures what it made', async () => {
    const {
      run: result,
      error,
      said,
    } = await run(['haiku.yaml', 'happy.yaml'], 2);

    expect(error).toBeUndefined();
    expect(result).toMatchObject({
      test: 'haiku',
      round: 1,
      ended: 'completed',
      checks: { passed: 5, total: 5, failed: [] },
      sentBack: 0,
      text: 'The dragon counts gold\nseven plus eight makes his smoke\ncurl in a question',
    });
    expect(result.toolCalls.total).toBeGreaterThan(5);
    expect(result).not.toHaveProperty('cost');
    expect(said).toContain('  a question was asked: answered');
  });

  it('ends a project that is not done in time, with what it got to', async () => {
    // Nobody hands out the work, so nothing gets written
    const { run: result, error } = await run(['idle-manager.yaml'], 0.15);

    expect(error).toMatch(/^Not done in 0.15 minutes|^Timed out/);
    expect(result).toMatchObject({
      ended: 'out_of_time',
      checks: { passed: 0, total: 5 },
    });
    expect(result).not.toHaveProperty('text');
  });

  it('stops an office that is still starting', async () => {
    let home = '';
    const working = withOffice(
      { scenario: ['idle-manager.yaml'] },
      false,
      async office => {
        home = office.home;
        for (;;) await office.events();
      }
    );
    const ended = expect(working).rejects.toThrow();

    await stopOffices(false);

    await ended;
    expect(home).not.toBe('');
    expect(fs.existsSync(home)).toBe(false);
  });
});
