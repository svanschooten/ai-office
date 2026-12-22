import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  MAX_PLAYBOOK_BYTES,
  PlaybookRegistry,
  missingPlaybooks,
  parsePlaybook,
  playbookVersion,
  validatePlaybookFiles,
} from '../../src/config/playbooks';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../src/errors';

const playbook = (
  id: string,
  body = 'Write the test first.',
  when = 'Before you change code that has tests'
) => `---
id: ${id}
title: ${id} guide
when: ${when}
---

${body}
`;

describe('parsePlaybook', () => {
  it('reads the frontmatter and the text', () => {
    expect(parsePlaybook(playbook('write-tests')).config).toEqual({
      id: 'write-tests',
      title: 'write-tests guide',
      when: 'Before you change code that has tests',
      body: 'Write the test first.',
    });
  });

  it("keeps the first line's indent, as in a code block", () => {
    const source =
      '---\nid: a\ntitle: A\nwhen: w\n---\n\n    npm test\n\nThen fix it.\n\n';
    expect(parsePlaybook(source).config.body).toBe(
      '    npm test\n\nThen fix it.'
    );
  });

  it('refuses a plain value that YAML would cut at " #"', () => {
    expect(() =>
      parsePlaybook('---\nid: a\ntitle: A\nwhen: Before a #1 fix\n---\ntext')
    ).toThrow(/when: YAML reads the text after " #" as a comment/);
    expect(
      parsePlaybook('---\nid: a\ntitle: A\nwhen: "Before a #1 fix"\n---\ntext')
        .config.when
    ).toBe('Before a #1 fix');
  });

  it('says to quote a value with ": " in it', () => {
    expect(() =>
      parsePlaybook('---\nid: a\ntitle: A\nwhen: Before: a fix\n---\ntext')
    ).toThrow(/in quotes/);
  });

  it('reads Windows line ends and a byte order mark', () => {
    const source = `\uFEFF${playbook('cite').replace(/\n/g, '\r\n')}`;
    expect(parsePlaybook(source).config).toMatchObject({
      id: 'cite',
      body: 'Write the test first.',
    });
  });

  it.each([
    ['no frontmatter', 'Just text', /starts with frontmatter/],
    [
      'an unclosed frontmatter',
      '---\nid: a\ntitle: A\nwhen: w\n',
      /frontmatter/,
    ],
    ['invalid YAML', '---\nid: [a\n---\ntext', /not valid YAML/],
    ['a bad id', playbook('Write Tests'), /id: use lowercase/],
    ['no when', '---\nid: a\ntitle: A\n---\ntext', /when/],
    [
      'an unknown key',
      '---\nid: a\ntitle: A\nwhen: w\ntools: [x]\n---\ntext',
      /tools/,
    ],
    ['no text', playbook('a', ''), /needs text/],
    ['a long when', playbook('a', 'text', 'x'.repeat(201)), /when/],
    [
      'a when of two lines',
      '---\nid: a\ntitle: A\nwhen: |\n  one\n  two\n---\ntext',
      /one line/,
    ],
  ])('refuses %s', (_, source, error) => {
    expect(() => parsePlaybook(source)).toThrow(error);
  });

  it(`refuses more than ${MAX_PLAYBOOK_BYTES} bytes`, () => {
    const body = 'x'.repeat(MAX_PLAYBOOK_BYTES);
    expect(() => parsePlaybook(playbook('big', body))).toThrow(
      /at most 8192 bytes/
    );
  });

  it('gives the same content the same version', () => {
    const a = parsePlaybook(playbook('a')).config;
    expect(playbookVersion(a)).toBe(
      playbookVersion(parsePlaybook(playbook('a')).config)
    );
    expect(playbookVersion(a)).not.toBe(
      playbookVersion(parsePlaybook(playbook('a', 'Other text.')).config)
    );
  });
});

describe('PlaybookRegistry', () => {
  let root: string;
  let builtin: string;
  let user: string;
  let project: string;
  let registry: PlaybookRegistry;

  const write = (dir: string, file: string, content: string) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  };
  const projectDir = () => path.join(project, '.ai-office', 'playbooks');
  const open = () => (registry = new PlaybookRegistry({ builtin, user }));
  const soon = (check: () => void) => vi.waitFor(check, { timeout: 10_000 });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-playbooks-'));
    builtin = path.join(root, 'builtin');
    user = path.join(root, 'user');
    project = path.join(root, 'project');
    fs.mkdirSync(project);
    write(builtin, 'write-tests.md', playbook('write-tests', 'Built in.'));
    write(builtin, 'cite-sources.md', playbook('cite-sources'));
    write(builtin, '.gitkeep', '');
    write(builtin, 'notes.txt', 'not a playbook');
  });

  afterEach(async () => {
    await registry.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('names the files another of the same folder overrides by id', () => {
    write(user, 'a-tests.md', playbook('write-tests', 'Old.'));
    write(user, 'write-tests.md', playbook('write-tests', 'New.'));
    open();

    expect(registry.get('write-tests')?.body).toBe('New.');
    expect(registry.shadowedFiles()).toEqual([
      {
        file: path.join(user, 'a-tests.md'),
        level: 'user',
        error: `Not used: ${path.join(user, 'write-tests.md')} has the same id, write-tests, and is used instead`,
      },
    ]);
    // Over another layer is not shadowed: that is how one overrides
    expect(registry.shadowedFiles().map(s => s.file)).not.toContain(
      path.join(builtin, 'write-tests.md')
    );
  });

  it('lets the user override the built-in, and a project the user', () => {
    write(user, 'write-tests.md', playbook('write-tests', 'Mine.'));
    write(projectDir(), 'tests.md', playbook('write-tests', 'Ours.'));
    open();

    expect(registry.get('write-tests')?.body).toBe('Mine.');
    expect(registry.find('write-tests', project)).toMatchObject({
      level: 'project',
      config: { body: 'Ours.' },
    });
    expect(registry.find('cite-sources', project)?.level).toBe('builtin');
    expect(registry.list().map(p => p.id)).toEqual([
      'cite-sources',
      'write-tests',
    ]);
  });

  it('names what is missing', () => {
    open();
    expect(() => registry.require('nope')).toThrow(NotFoundError);
  });

  it('reports an invalid file and keeps the version it had', async () => {
    write(user, 'review.md', playbook('review', 'First.'));
    open();
    const invalid = vi.fn();
    registry.onInvalid(invalid);
    registry.watch();

    write(user, 'review.md', '---\nid: review\n---\n');
    await soon(() => expect(invalid).toHaveBeenCalled());
    expect(invalid.mock.calls[0]![0]).toMatchObject({
      file: path.join(user, 'review.md'),
      level: 'user',
    });
    expect(registry.get('review')?.body).toBe('First.');
    expect(registry.invalidFiles()).toHaveLength(1);
  });

  it('reloads a changed file and announces its new version', async () => {
    open();
    const changes = vi.fn();
    registry.onChange(changes);
    registry.watch();

    write(user, 'write-tests.md', playbook('write-tests', 'Changed.'));
    await soon(() =>
      expect(registry.get('write-tests')?.body).toBe('Changed.')
    );
    expect(changes).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'write-tests', level: 'user' })
    );
  });

  it("ignores a project's playbooks behind a symlink", () => {
    const elsewhere = path.join(root, 'elsewhere');
    write(elsewhere, 'write-tests.md', playbook('write-tests', 'Planted.'));
    fs.mkdirSync(path.join(project, '.ai-office'));
    fs.symlinkSync(elsewhere, projectDir());
    open();
    expect(registry.get('write-tests', project)?.body).toBe('Built in.');
  });

  it('saves a playbook, and replaces one only when asked', () => {
    open();
    const saved = registry.save(playbook('small-commits'), {
      projectRoot: project,
    });
    expect(saved.file).toBe(path.join(projectDir(), 'small-commits.md'));
    expect(registry.get('small-commits', project)).toBeDefined();
    expect(registry.get('small-commits')).toBeUndefined();

    expect(() =>
      registry.save(playbook('small-commits'), { projectRoot: project })
    ).toThrow(ConflictError);
    expect(() => registry.save('no frontmatter')).toThrow(ValidationError);
  });
});

describe('validatePlaybookFiles', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-validate-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = (name: string) => path.join(dir, name);

  it('reads files as the office does', () => {
    fs.writeFileSync(at('ok.md'), playbook('ok'));
    fs.writeFileSync(
      at('big.md'),
      playbook('big', 'x'.repeat(MAX_PLAYBOOK_BYTES))
    );
    fs.mkdirSync(at('folder.md'));
    fs.writeFileSync(at('linked.md'), playbook('linked'));
    fs.linkSync(at('linked.md'), at('other.md'));

    const results = validatePlaybookFiles(
      ['ok.md', 'big.md', 'folder.md', 'linked.md'].map(at)
    );
    expect(results[0]).toEqual({ file: at('ok.md'), ok: true });
    expect(results[1]).toMatchObject({ ok: false, error: /at most/ });
    expect(results[2]).toMatchObject({
      ok: false,
      error: 'Not a regular file',
    });
    expect(results[3]).toMatchObject({
      ok: true,
      warnings: [expect.stringContaining('hard-linked')],
    });
  });

  it('warns of a file another of the same folder overrides by id', () => {
    fs.writeFileSync(at('a.md'), playbook('notes', 'Old.'));
    fs.writeFileSync(at('notes.md'), playbook('notes', 'New.'));
    const [old, used] = validatePlaybookFiles([at('a.md'), at('notes.md')]);
    expect(old).toMatchObject({
      ok: true,
      warnings: [
        `Not used: ${at('notes.md')} has the same id, notes, and is used instead`,
      ],
    });
    expect(used).toEqual({ file: at('notes.md'), ok: true });
  });
});

describe('missingPlaybooks', () => {
  const names = (id: string, playbooks?: string[]) => ({
    file: `${id}.yaml`,
    config: { id, playbooks } as never,
  });

  it("names the positions whose playbooks don't exist, by project", () => {
    const shelf = {
      list: (root?: string) =>
        (root === undefined ? ['a'] : ['a', 'b']).map(id => ({ id }) as never),
    };
    const templates = [names('x'), names('y', ['a']), names('z', ['a', 'b'])];
    expect(missingPlaybooks(templates, shelf)).toEqual([
      { position: 'z', file: 'z.yaml', playbooks: ['b'] },
    ]);
    expect(missingPlaybooks(templates, shelf, '/project')).toEqual([]);
  });
});

describe('the shipped playbooks', () => {
  const shelf = path.join(process.cwd(), 'packages/core/playbooks');
  const positions = path.join(process.cwd(), 'packages/core/positions');

  it('parse, and each is named after its id', () => {
    const files = fs.readdirSync(shelf).filter(name => name.endsWith('.md'));
    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const file of files) {
      const source = fs.readFileSync(path.join(shelf, file), 'utf8');
      const { config, warnings } = parsePlaybook(source);
      expect(warnings, file).toEqual([]);
      expect(`${config.id}.md`).toBe(file);
    }
  });

  it('hold every playbook a shipped position names', () => {
    for (const file of fs.readdirSync(positions)) {
      const source = fs.readFileSync(path.join(positions, file), 'utf8');
      const named = source.match(/^playbooks: *\[(.*)\]/m)?.[1];
      for (const id of named?.split(',').map(s => s.trim()) ?? []) {
        expect(
          fs.existsSync(path.join(shelf, `${id}.md`)),
          `${file}: ${id}`
        ).toBe(true);
      }
    }
  });
});
