import { execFile, spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import {
  runProject,
  stopOffices,
  withOffice,
} from '@svanschooten/ai-office-cli/benchmark/run-project';
import { BENCHMARK } from '@svanschooten/ai-office-cli/benchmark/tests';
import { CLI } from '@svanschooten/ai-office-cli/benchmark/office';
import { packageRoot } from '@svanschooten/ai-office-core/config/defaults';
import type { FakeCall } from '@svanschooten/ai-office-daemon/runtime/backends/fake/model';
import { OfficeDatabase } from '@svanschooten/ai-office-daemon/store/office-database';
import { fakeModel } from './harness';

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
      office: { prepare: fakeModel(scenario) },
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
      startedAt: expect.stringMatching(/^20.*Z$/),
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

  it('ends a project whose model can not be used any more, and says why', async () => {
    const { run: result, unusable } = await run(['no-credit.yaml'], 2);

    expect(result).toMatchObject({ ended: 'stopped', checks: { passed: 0 } });
    expect(unusable).toContain('the credit or quota is used up');
  });

  it('stops an office that is still starting', async () => {
    let home = '';
    const working = withOffice(
      { prepare: fakeModel(['idle-manager.yaml']) },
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

describe('ai-office benchmark run', () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-benchmark-home-'));
    fs.mkdirSync(path.join(home, 'config'));
  });
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

  const cli = (...args: string[]) =>
    promisify(execFile)(process.execPath, [CLI, 'benchmark', ...args], {
      cwd: home,
      env: { PATH: process.env.PATH, HOME: home, AI_OFFICE_HOME: home },
    });

  /** An office whose every position uses the fake model, with a price. */
  function prepareOffice(): void {
    fakeModel(['haiku.yaml', 'happy.yaml'])(home);
    fs.appendFileSync(
      path.join(home, 'config/backends.yaml'),
      '    pricing: { fake: { input_per_mtok: 1, output_per_mtok: 2, cache_read_per_mtok: 0.1 } }\n'
    );
    // The only model the fake backend has
    const shipped = path.join(packageRoot(), 'positions');
    fs.mkdirSync(path.join(home, 'positions'));
    for (const file of fs.readdirSync(shipped)) {
      const source = fs.readFileSync(path.join(shipped, file), 'utf8');
      const [backend, model] =
        file === 'ceo.yaml'
          ? ['backend', 'model']
          : ['default_backend', 'default_model'];
      fs.writeFileSync(
        path.join(home, 'positions', file),
        `${source}\n${backend}: lmstudio\n${model}: fake\n`
      );
    }
  }

  it('tests your office, saves the result and says how to share it', async () => {
    prepareOffice();

    const { stdout, stderr } = await cli('run', '--tests', 'haiku', '--json');

    expect(stderr).toContain('Your own office: 1 test, 1 time.');
    expect(stderr).toContain('It takes 45 min at most');
    const { result, file, report } = JSON.parse(stdout);
    expect(result).toMatchObject({
      own: true,
      prices: [{ model: 'fake', input: 1, cached: 0.1, output: 2 }],
      results: [{ test: 'haiku', ended: 'completed' }],
    });
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(result);
    expect(fs.readFileSync(report, 'utf8')).toContain('Haiku');

    const shared = await cli('share', result.id, '--context', 'lab').catch(
      (error: { stderr: string }) => error
    );
    expect(shared.stderr).toContain('works on this machine only');
  });

  it('has its workers never know what your office remembers of you', async () => {
    prepareOffice();
    const calls = path.join(home, 'calls.jsonl');
    fs.appendFileSync(
      path.join(home, 'config/backends.yaml'),
      `    record: ${JSON.stringify(calls)}\n`
    );
    fs.writeFileSync(
      path.join(home, 'config/config.yaml'),
      'memory: { propose: true }\n'
    );
    const database = new OfficeDatabase(path.join(home, 'office.db'));
    await database.initializeSchema();
    const fact = await database.memory.add('I write about otters', 20);
    await database.close();
    expect(fact).toBeDefined();

    const { stdout } = await cli('run', '--tests', 'haiku', '--json');

    expect(JSON.parse(stdout).result.results).toMatchObject([
      { ended: 'completed' },
    ]);
    const asked = fs.readFileSync(calls, 'utf8').trim().split('\n');
    // The instructions of every agent are in there
    const systems = asked.map(line => (JSON.parse(line) as FakeCall).system);
    for (const agent of ['the CEO', 'lead Project Manager', 'content writer']) {
      expect(systems.join()).toContain(agent);
    }
    expect(asked.join()).not.toMatch(/otters|asked the office to remember/);
  });

  it('goes on with a run that was stopped, where it was', async () => {
    prepareOffice();
    const running = spawn(
      process.execPath,
      [CLI, 'benchmark', 'run', '--tests', 'haiku', '--rounds', '2', '--yes'],
      {
        cwd: home,
        env: { PATH: process.env.PATH, HOME: home, AI_OFFICE_HOME: home },
      }
    );
    let said = '';
    running.stderr.on('data', (text: Buffer) => {
      const before = said.includes('round 2');
      said += text.toString();
      if (!before && said.includes('round 2')) running.kill('SIGINT');
    });
    const code = await new Promise(resolve => running.on('exit', resolve));

    expect(code).toBe(130);
    const id = /--resume (\S+)/.exec(said)![1]!;
    const file = path.join(home, 'benchmarks', `${id}.json`);
    const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
    const { results: before } = read();
    expect(before).toHaveLength(1);

    const { stderr } = await cli('run', '--resume', id, '--yes');

    expect(stderr).toContain('1 of 2 projects are done');
    expect(stderr).not.toContain('round 1');
    const { results } = read();
    expect(results).toMatchObject([{ round: 1 }, { round: 2 }]);
    expect(results[0]).toEqual(before[0]);

    await expect(cli('run', '--resume', id, '--yes')).rejects.toMatchObject({
      stderr: expect.stringContaining('nothing left'),
    });
    await expect(
      cli('run', '--resume', id, '--rounds', '3', '--yes')
    ).rejects.toMatchObject({
      stderr: expect.stringContaining('without --rounds'),
    });
  });

  it('refuses what it could not do, before it starts anything', async () => {
    await expect(cli('run')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('There is no office in'),
    });
    await expect(cli('run', '--context', '32768')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('--context-tokens'),
    });
    await expect(
      cli('run', '--base', '--model', 'm', '--tests', 'nope')
    ).rejects.toMatchObject({
      stderr: expect.stringContaining('No test nope'),
    });
  });
});
