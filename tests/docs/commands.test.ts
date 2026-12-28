/**
 * Every command the documents show exists, with the options they give it.
 * `tests/e2e/tutorial.e2e.ts` also runs the tutorial.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Command } from 'commander';
import * as yaml from 'yaml';
import { ACTIVE_PROJECT_STATES } from '@svanschooten/ai-office-core/lifecycle/project';
import { EXIT } from '@svanschooten/ai-office-cli/errors';
import { buildCli } from '@svanschooten/ai-office-cli/program';
import { inlineCommands, shellCommands, words } from './commands';

const DOCUMENTS = [
  'README.md',
  'ARCHITECTURE.md',
  'SCHEMAS.md',
  'skills/ai-office/SKILL.md',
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
  // The global flags, and those of every command on the way down
  const options = [...program.options];
  let named = false;
  let positionals = 0;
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
      if (
        !word.includes('=') &&
        (option?.required === true || option?.optional === true)
      ) {
        i++;
      }
      continue;
    }
    const below =
      positionals === 0
        ? current.commands.find(
            c => c.name() === word || c.aliases().includes(word)
          )
        : undefined;
    if (below !== undefined) {
      options.push(...current.options);
      current = below;
      named = true;
      continue;
    }
    const declared = current.registeredArguments;
    if (declared.length === 0) {
      return `${current.name()} has no command ${word}`;
    }
    positionals++;
    if (positionals > declared.length && declared.at(-1)?.variadic !== true) {
      return `${current.name()} takes no argument ${word}`;
    }
  }
  return undefined;
}

describe('the skill for assistants', () => {
  const file = 'skills/ai-office/SKILL.md';
  const text = fs.readFileSync(file, 'utf8');

  it('starts with the fields assistants find it by', () => {
    const [, head = ''] = /^---\n([\s\S]*?)\n---\n/.exec(text) ?? [];
    const fields = yaml.parse(head) as { name: string; description: string };
    // The name is that of its folder
    expect(fields.name).toBe('ai-office');
    expect(fields.description.length).toBeGreaterThan(50);
    expect(fields.description.length).toBeLessThanOrEqual(1024);
  });

  it('names every status and exit code there is, and stays short', () => {
    const ends = ['paused', 'completed', 'failed', 'cancelled'];
    const missing = [...ACTIVE_PROJECT_STATES, ...ends].filter(
      s => !text.includes(`\`${s}\``)
    );
    expect(missing).toEqual([]);
    for (const code of Object.values(EXIT)) {
      if (code !== EXIT.ok) expect(text).toContain(`\n| ${code} |`);
    }
    expect(text.split(/\s+/).length).toBeLessThan(1300);
  });

  it('shows no command that decides with --yes', () => {
    const commands = [...shellCommands(file), ...inlineCommands(file)];
    expect(commands.filter(c => /--yes|(^|\s)-y(\s|$)/.test(c))).toEqual([]);
  });
});

describe('the commands in the documents', () => {
  it('finds a wrong one', () => {
    expect(problem('ai-office team list')).toBeDefined();
    expect(problem('ai-office office status --nope')).toBeDefined();
    expect(problem('ai-office -p x board show [--watch]')).toBeUndefined();
    // Options after the arguments count too
    expect(problem('ai-office approve team <id> --nope')).toBeDefined();
    expect(
      problem('ai-office project create "x" --name y --nope')
    ).toBeDefined();
    expect(problem('ai-office worker show a b')).toBeDefined();
    expect(
      problem('ai-office project create "x" --name y --dir z')
    ).toBeUndefined();
  });

  it('leaves out what is only planned, and nothing else', () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-docs-'));
    const file = path.join(folder, 'plan.md');
    fs.writeFileSync(
      file,
      [
        '- [ ] **Later:** `ai-office later` and',
        '      also `ai-office even-later`.',
        '- [x] `ai-office done`,',
        '      `ai-office done-too`.',
        '',
        'Text with `ai-office text`.',
      ].join('\n')
    );
    try {
      expect(inlineCommands(file)).toEqual([
        'ai-office done',
        'ai-office done-too',
        'ai-office text',
      ]);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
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
