import * as fs from 'fs';
import * as path from 'path';
import { TemporaryOffice } from '@svanschooten/ai-office-cli/benchmark/office';
import { stopOffices } from '@svanschooten/ai-office-cli/benchmark/run-project';
import { fakeModel } from './harness';

describe('a benchmark that the daemon runs', () => {
  let office: TemporaryOffice;
  beforeEach(async () => {
    office = await TemporaryOffice.create({
      prepare: fakeModel(['haiku.yaml', 'happy.yaml']),
      config: { benchmarks: { shared: false } },
      timeoutMs: 60_000,
    });
  });
  afterEach(async () => {
    await stopOffices(false);
    await office.destroy();
  });

  type Runs = {
    items: { id: string; state: string; done: number }[];
    starting: boolean;
    failed?: string;
  };
  const status = () => office.cli<Runs>('benchmark', 'status');
  async function until(check: (runs: Runs) => boolean): Promise<Runs> {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const runs = await status();
      if (check(runs)) return runs;
      if (Date.now() > deadline) {
        throw new Error(`Waited too long: ${JSON.stringify(runs)}`);
      }
      await new Promise(resolve => setTimeout(resolve, 300));
    }
  }
  const run = (...args: string[]) =>
    office.cli('benchmark', 'run', '--background', ...args);
  const ONE_MODEL = ['--base', '--backend', 'lmstudio', '--model', 'fake'];

  it('starts it, stops it and goes on with it', async () => {
    const preview = await run(...ONE_MODEL, '--tests', 'haiku', '--dry-run');
    expect(preview).toMatchObject({
      what: 'fake: 1 test, 1 time.',
      notes: [expect.stringContaining('the same model server')],
    });

    await run(...ONE_MODEL, '--tests', 'haiku', '--rounds', '2');
    const again = await office.runCli([
      'benchmark',
      'run',
      '--background',
      ...ONE_MODEL,
      ...['--tests', 'haiku'],
    ]);
    expect(again.err).toContain('running already');

    const { items } = await until(
      ({ items: [first] }) => first?.done === 1 && first.state === 'running'
    );
    const { id } = items[0]!;
    // Another daemon finds it too
    await office.stop();
    await office.start();
    await office.cli('benchmark', 'stop');
    await until(({ items: [first] }) => first!.state === 'stopped');

    await run('--resume', id);
    await until(({ items: [first] }) => first!.state === 'done');
    const file = path.join(office.home, 'benchmarks', `${id}.json`);
    const result = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(result).toMatchObject({
      model: 'fake',
      results: [{ round: 1 }, { round: 2 }],
    });
    expect(result).not.toHaveProperty('own');
    // What each team made stays, to compare it with that of another
    for (const round of [1, 2]) {
      const work = path.join(
        file.replace(/\.json$/, ''),
        `haiku-${round}/work`
      );
      expect(fs.readdirSync(work)).toEqual(['haiku.md']);
    }
  });

  it('says why one could not start', async () => {
    const refused = await office.runCli([
      'benchmark',
      'run',
      '--background',
      '--base',
      '--backend',
      'nowhere',
      '--model',
      'm',
    ]);
    expect(refused.err).toContain('has no backend \\"nowhere\\"');

    // The haiku needs no containers, which a Mac in CI has none of
    await run(
      ...['--base', '--backend', 'lmstudio', '--model', 'other'],
      ...['--tests', 'haiku']
    );
    const { failed } = await until(runs => !runs.starting);
    expect(failed).toContain('The server has no model "other"');
  });
});
