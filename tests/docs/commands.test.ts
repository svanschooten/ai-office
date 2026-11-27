/**
 * Every command the documents show exists, with the options they give it.
 * `tests/e2e/tutorial.e2e.ts` also runs the tutorial.
 */
import * as fs from 'fs';
import { Command } from 'commander';
import { buildCli } from '../../src/cli/program';
import { inlineCommands, shellCommands, words } from './commands';

const DOCUMENTS = [
  'README.md',
  'ARCHITECTURE.md',
  'SCHEMAS.md',
  ...fs
    .readdirSync('docs')
    // Generated from the commands themselves
    .filter(name => name.endsWith('.md') && name !== 'cli.md')
    .map(name => `docs/${name}`),
];

const { program } = buildCli({
  env: {},
  cwd: '/',
  interrupted: () => new AbortController().signal,
  io: { out: () => {}, err: () => {} },
});

/** What is wrong with a command line, if anything. */
function problem(line: string): string | undefined {
  // Up to what the shell does with it; `[optional]` parts count
  const [command = ''] = line.split(/\s(?:\||>|&&|#)\s/);
  const given = words(command.replace(/[[\]]/g, ' '));
  const at = given.findIndex(
    w => w === 'ai-office' || w.endsWith('/ai-office')
  );
  let current: Command = program;
  const options = [...program.options];
  let named = false;
  for (let i = at + 1; i < given.length; i++) {
    const word = given[i]!;
    // Running text: "…", or a placeholder for the command itself
    if (word === '…' || (!named && word.startsWith('<'))) return undefined;
    if (word.startsWith('-') && word !== '-') {
      const flag = word.split('=')[0]!;
      const option = [...options, ...current.options].find(
        o => o.long === flag || o.short === flag
      );
      if (option === undefined && !['--help', '--version'].includes(flag)) {
        return `${current.name()} has no option ${flag}`;
      }
      if (option?.required === true || option?.optional === true) i++;
      continue;
    }
    const below = current.commands.find(c => c.name() === word);
    if (below !== undefined) {
      current = below;
      named = true;
    } else if (current.registeredArguments.length === 0) {
      return `${current.name()} has no command ${word}`;
    } else {
      break;
    }
  }
  return undefined;
}

describe('the commands in the documents', () => {
  it('finds a wrong one', () => {
    expect(problem('ai-office team list')).toBeDefined();
    expect(problem('ai-office office status --nope')).toBeDefined();
    expect(problem('ai-office -p x board show [--watch]')).toBeUndefined();
  });

  it.each(DOCUMENTS)('all exist: %s', file => {
    const lines = [
      ...shellCommands(file).filter(l => /(^|\s)ai-office\s/.test(l)),
      ...inlineCommands(file),
    ]
      // A shell line that installs or runs it some other way
      .filter(l => !/^(docker|git|cd|npm|sudo|source) /.test(l));
    const wrong = lines
      .map(line => [line, problem(line)])
      .filter(([, why]) => why !== undefined);
    expect(wrong).toEqual([]);
  });
});
