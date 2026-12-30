/**
 * `benchmark compare`: what two models made of the same test, without their
 * names until you say which is better.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { Command } from 'commander';
import chalk from 'chalk';
import {
  BENCHMARK_TEST_INFO,
  BENCHMARK_TESTS,
  type BenchmarkTest,
} from '@svanschooten/ai-office-core/benchmarks';
import {
  VERDICTS,
  type Verdict,
} from '@svanschooten/ai-office-core/benchmark-comparisons';
import type { BenchmarkVerdicts } from '@svanschooten/ai-office-contract';
import type { Outcome, Runner } from '../action';
import type { CommandContext } from '../context';
import { UsageError } from '../errors';
import { printable, printableText, table } from '../format';

const SIDES = ['a', 'b'] as const;
/** Of one file, in the terminal. */
const MAX_LINES = 60;

async function compare(
  context: CommandContext,
  test: string | undefined,
  { save }: { save?: string }
): Promise<Outcome> {
  const known = BENCHMARK_TESTS.find(id => id === test);
  if (test !== undefined && known === undefined) {
    throw new UsageError(
      `Unknown test: ${test}. Choose from ${BENCHMARK_TESTS.join(', ')}`
    );
  }
  const { client } = context;
  const { pair } = await client.postBenchmarkComparisons(
    known === undefined ? {} : { test: known }
  );
  if (pair === undefined) {
    return {
      data: null,
      text: 'Nothing left to compare. It takes two results of the same test, by different models, of which the office has what they made: ai-office benchmark run makes one.',
    };
  }
  const { name, what } = BENCHMARK_TEST_INFO[pair.test];
  const lines = [chalk.bold(name), what];
  const short = save === undefined ? [] : await saveBoth(context, pair, save);
  for (const side of SIDES) {
    lines.push('', chalk.bold(side.toUpperCase()));
    if (save !== undefined) {
      lines.push(`  ${path.resolve(save, side.toUpperCase())}`);
      continue;
    }
    for (const file of pair[side]) {
      if (file.kind === 'picture') {
        lines.push(`  ${printable(file.path)}: a picture, see it with --save`);
        continue;
      }
      const { content, cut } = await client.getBenchmarkComparisonsByIdFile(
        pair.id,
        { side, path: file.path }
      );
      const text = printableText(content);
      lines.push(
        chalk.dim(`  ${printable(file.path)}`),
        ...text.slice(0, MAX_LINES).map(line => `  ${line}`.trimEnd())
      );
      if (text.length > MAX_LINES) {
        lines.push(chalk.dim('  … more with --save'));
      } else if (cut === true) {
        lines.push(chalk.dim('  … only the start of this file is shown'));
      }
    }
  }
  return {
    data: pair,
    text: [
      ...lines,
      ...(short.length === 0
        ? []
        : ['', 'Too large, so only the start of these was saved:']),
      ...short.map(file => `  ${printable(file)}`),
      '',
      `Which is better? ai-office benchmark verdict ${pair.id} <${VERDICTS.join('|')}>`,
    ],
  };
}

/** Says of which files it saved only the start. */
async function saveBoth(
  { client }: CommandContext,
  pair: { id: string; a: { path: string }[]; b: { path: string }[] },
  folder: string
): Promise<string[]> {
  const root = path.resolve(folder);
  const short: string[] = [];
  if (fs.existsSync(root) && fs.readdirSync(root).length > 0) {
    throw new UsageError(`${root} is not empty: give a new folder`);
  }
  for (const side of SIDES) {
    const below = path.join(root, side.toUpperCase());
    fs.mkdirSync(below, { recursive: true });
    for (const file of pair[side]) {
      const to = path.resolve(below, file.path);
      // The office can be on another computer
      if (!to.startsWith(below + path.sep)) {
        throw new Error(`Not a file name: ${printable(file.path)}`);
      }
      const { kind, content, cut } =
        await client.getBenchmarkComparisonsByIdFile(pair.id, {
          side,
          path: file.path,
        });
      if (cut === true) short.push(to);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, content, kind === 'picture' ? 'base64' : 'utf8');
    }
  }
  return short;
}

async function verdict(
  context: CommandContext,
  id: string,
  given: string
): Promise<Outcome> {
  const chosen = VERDICTS.find(own => own === given.toLowerCase());
  if (chosen === undefined) {
    throw new UsageError(
      `Unknown: ${given}. Choose from ${VERDICTS.join(', ')}`
    );
  }
  const judged = await context.client.postBenchmarkComparisonsByIdVerdict(id, {
    verdict: chosen,
  });
  const { a, b, test } = judged;
  return {
    data: judged,
    text: [
      SAID[chosen],
      `  A: ${printable(a.model)}`,
      `  B: ${printable(b.model)}`,
      `The next one: ai-office benchmark compare ${test}`,
    ],
  };
}

const SAID: Record<Verdict, string> = {
  a: 'A is better.',
  b: 'B is better.',
  equal: 'They are equally good.',
  neither: 'Neither is good enough.',
};

const nameOf = (test: BenchmarkTest) => BENCHMARK_TEST_INFO[test].name;

const rows = (models: BenchmarkVerdicts['models']) =>
  table(
    models.map(({ model, better, equal, worse, neither }) => ({
      model: printable(model),
      better,
      equal,
      worse,
      neither,
    }))
  );

async function verdicts(context: CommandContext): Promise<Outcome> {
  const all = await context.client.getBenchmarkComparisons();
  const left = all.tests.filter(own => own.left > 0);
  return {
    data: all,
    text: [
      ...(all.judged.length === 0
        ? ['You have not compared any results yet.']
        : [chalk.bold('All tests'), ...rows(all.models)]),
      ...all.tests
        .filter(own => own.judged > 0)
        .flatMap(own => [
          '',
          chalk.bold(`${nameOf(own.test)}, ${own.judged} compared`),
          ...rows(own.models),
        ]),
      '',
      left.length === 0
        ? 'Nothing left to compare.'
        : `Left to compare: ${left.map(own => `${own.test} (${own.left})`).join(', ')}. Start with ai-office benchmark compare`,
    ],
  };
}

export function registerCompareCommands(benchmark: Command, run: Runner) {
  benchmark
    .command('compare')
    .description(
      'See what two models made of the same test, without their names'
    )
    .argument('[test]', 'Of this test only')
    .option('--save <folder>', 'Save both in a new folder, to open them there')
    .action(run.action(compare));

  benchmark
    .command('verdict')
    .description('Say which of the two is better, and see what made them')
    .argument('<id>', 'The id that benchmark compare gave')
    .argument('<verdict>', 'a, b, equal, or neither when none is good enough')
    .action(run.action(verdict));

  benchmark
    .command('verdicts')
    .description('How the models did in your own eyes')
    .action(run.action(verdicts));
}
