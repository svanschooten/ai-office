import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { editsOf, editTemplate, readTemplate, type Fields } from '@/lib/position-yaml';

/** The text after a form changed what it says. */
function edit(text: string, change: (fields: Fields) => void): string {
  const before = readTemplate(text)!;
  const after = structuredClone(before);
  change(after);
  const result = editTemplate(text, editsOf(before, after))!;
  expect(readTemplate(result)).toEqual(after);
  return result;
}

const TEXT = `# Mine
id: online   # keep
name: "Online"

system_prompt: |
  Look things up.

  # Not a comment

# What it may use
tools:
  allowed:
    - read_file   # to read
    - web_search
  execute_code:
    languages: [javascript, python]   # both
execution:   # mine
    # why
    image: node:22   # pinned

checks:
  # First
  - id: tests
    command: npm test   # all
  # Second
  - id: lint
    command: npm run lint
`;

describe('editing the text of a template', () => {
  it('changes a value where it stands', () => {
    expect(edit(TEXT, f => (f['name'] = 'Off: line'))).toBe(TEXT.replace('"Online"', '"Off: line"'));
    expect(edit(TEXT, f => ((f['execution'] as Fields)['image'] = 'node:24'))).toBe(
      TEXT.replace('node:22', 'node:24')
    );
    expect(edit(TEXT, f => ((f['checks'] as Fields[])[0]!['command'] = 'npm t'))).toBe(
      TEXT.replace('npm test', 'npm t')
    );
  });

  it('quotes a value only while it needs it', () => {
    const typed = edit('a: npm\n', f => (f['a'] = 'npm '));
    expect(typed).toBe('a: "npm "\n');
    expect(edit(typed, f => (f['a'] = 'npm t'))).toBe('a: npm t\n');
  });

  it('adds what was not there after what is beside it', () => {
    expect(edit(TEXT, f => ((f['execution'] as Fields)['network'] = 'egress'))).toBe(
      TEXT.replace('# pinned\n', '# pinned\n    network: egress\n')
    );
    expect(edit(TEXT, f => (f['limits'] = { max_task_steps: 5 }))).toBe(
      `${TEXT}limits:\n  max_task_steps: 5\n`
    );
    expect(edit(TEXT, f => ((f['checks'] as Fields[])[0]!['required'] = false))).toBe(
      TEXT.replace('# all\n', '# all\n    required: false\n')
    );
    expect(edit('id: a', f => (f['icon'] = '💻'))).toBe('id: a\nicon: 💻\n');
  });

  it('takes out a value, and a group that is left empty, but no comment on it', () => {
    expect(edit(TEXT, f => delete f['execution'])).toBe(
      TEXT.replace('execution:   # mine\n    # why\n    image: node:22   # pinned\n', '# mine\n')
    );
    const one = 'a: 1  # one\nlimits: # l\n  max_task_steps: 5 # five\nb: 2\n';
    expect(edit(one, f => delete f['limits'])).toBe('a: 1  # one\n# l\nb: 2\n');
  });

  it('writes the prompt as a block, with the lines after it as they were', () => {
    const text = 'You find things.\n\n  Indented: yes # really\n';
    expect(edit(TEXT, f => (f['system_prompt'] = text))).toBe(
      TEXT.replace(
        '  Look things up.\n\n  # Not a comment\n',
        '  You find things.\n\n    Indented: yes # really\n'
      )
    );
    expect(edit(TEXT, f => (f['system_prompt'] = 'One line'))).toContain(
      'system_prompt: |-\n  One line\n\n# What it may use\n'
    );
  });

  it('adds to and takes from a list, and keeps the comments of what stays', () => {
    const allowed = (f: Fields) => (f['tools'] as { allowed: string[] }).allowed;
    const more = edit(TEXT, f => allowed(f).push('ask_user'));
    expect(more).toContain('- read_file # to read\n    - web_search\n    - ask_user\n  execute_code:');
    expect(more).toContain('[javascript, python]   # both');
    const less = edit(TEXT, f => allowed(f).pop());
    expect(less).toContain('- read_file # to read\n  execute_code:');
    const flow = edit(TEXT, f => {
      ((f['tools'] as Fields)['execute_code'] as Fields)['languages'] = ['python', 'bash'];
    });
    expect(flow).toContain('languages: [python, bash] # both\n');
    expect(flow).toContain('- read_file   # to read');
  });

  it('adds and takes out rows', () => {
    const rows = (f: Fields) => f['checks'] as Fields[];
    const more = edit(TEXT, f => rows(f).push({ id: 'types', command: 'tsc' }));
    expect(more).toContain('  - id: types\n    command: tsc\n');
    const less = edit(TEXT, f => rows(f).splice(0, 1));
    expect(less).toContain('# Second\n  - id: lint\n');
    expect(less).not.toContain('npm test');
    for (const text of [more, less]) {
      // Nothing before the checks changed
      expect(text.startsWith(TEXT.slice(0, TEXT.indexOf('checks:')))).toBe(true);
    }
    expect(edit(TEXT, f => delete f['checks'])).not.toContain('checks');
  });

  it('writes a layout it can not edit anew', () => {
    const flow = 'a: 1   # one\nexecution: { image: x }\nb: 2   # two\n';
    const result = edit(flow, f => ((f['execution'] as Fields)['network'] = 'none'));
    expect(result).toContain('# one');
    expect(result).toContain('b: 2   # two');
    expect(edit('execution:\n', f => (f['execution'] = { image: 'x' }))).toBe('execution:\n  image: x\n');
  });

  it('can not edit what it can not read', () => {
    expect(readTemplate('id: [')).toBeUndefined();
    expect(readTemplate('- a')).toBeUndefined();
    expect(editTemplate('id: [', [{ path: ['id'], value: 'a' }])).toBeUndefined();
  });

  const folder = join(__dirname, '../../../packages/core/positions');
  it.each(readdirSync(folder).filter(f => f.endsWith('.yaml')))('edits the shipped %s', file => {
    const text = readFileSync(join(folder, file), 'utf8');
    const count = (t: string) => t.match(/^#/gm)?.length;
    const changes: ((f: Fields) => void)[] = [
      f => (f['name'] = 'Another'),
      f => (f['system_prompt'] += 'One more line.\n'),
      f => (f['limits'] = { max_task_steps: 5 }),
      f => (f['tools'] as { allowed: string[] }).allowed.push('web_browse'),
      f => (f['tools'] as { allowed: string[] }).allowed.shift(),
    ];
    for (const change of changes) {
      const result = edit(text, change);
      expect(count(result)).toBe(count(text));
      const lines = new Set(result.split('\n'));
      // At most a line is lost
      expect(text.split('\n').filter(l => !lines.has(l)).length).toBeLessThanOrEqual(1);
    }
  });
});
