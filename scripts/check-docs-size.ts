/**
 * Warns when a change makes a document longer than its number of words in
 * `docs-size.json`, and never fails:
 *
 *   tsx scripts/check-docs-size.ts [base]
 *
 * Whether the document should be shorter is for people to say.
 */
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import sizes from './docs-size.json';

const NUMBERS = 'scripts/docs-size.json';

/** Generated, kept as it was, a changelog, or with a hard limit of its own. */
const LEFT_OUT =
  /^docs\/(cli|api|benchmarks)\.md$|^docs\/archive\/|(^|\/)CHANGELOG\.md$|^skills\//;

export interface Sizes {
  /** For a document without a number of its own. */
  default: number;
  documents: Record<string, number>;
}

const git = (root: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 50_000_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

/** All Markdown files in the repository, new ones included, by their path in it. */
export function documents(root: string): string[] {
  const listed = git(
    root,
    ...['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    '*.md'
  );
  return [...new Set(listed.split('\0'))]
    .filter(file => file !== '' && fs.existsSync(path.join(root, file)))
    .sort();
}

const countWords = (text: string): number => text.match(/\S+/g)?.length ?? 0;

/** A warning for each document that is over its number and grew since `base`. */
export function sizeWarnings(
  root: string,
  base: string,
  { default: standard, documents: own }: Sizes = sizes
): string[] {
  const from = git(root, 'merge-base', base, 'HEAD').trim();
  const before = new Set(
    git(root, 'ls-tree', '-r', '-z', '--name-only', from).split('\0')
  );
  const now = documents(root);
  const grown = now.flatMap(file => {
    if (LEFT_OUT.test(file)) return [];
    const words = countWords(fs.readFileSync(path.join(root, file), 'utf8'));
    const most = own[file] ?? standard;
    if (words <= most) return [];
    const added =
      words -
      (before.has(file) ? countWords(git(root, 'show', `${from}:${file}`)) : 0);
    if (added <= 0) return [];
    return [
      `::warning file=${file}::${file} has ${words} words, and its number is ${most}. ` +
        `This change added ${added}. Can it be shorter, or split? ` +
        `If it is long for a reason, give it a higher number in ${NUMBERS}.`,
    ];
  });
  const gone = Object.keys(own)
    .filter(file => before.has(file) && !now.includes(file))
    .map(
      file =>
        `::warning file=${NUMBERS}::${file} has a number, but this change moved or removed it. Do the same with its number.`
    );
  return [...grown, ...gone];
}

if (require.main === module) {
  const [base = 'origin/master'] = process.argv.slice(2);
  const warnings = sizeWarnings(path.resolve(__dirname, '..'), base);
  for (const warning of warnings) process.stdout.write(`${warning}\n`);
  if (warnings.length === 0) {
    process.stdout.write('No document grew past its number of words.\n');
  }
}
