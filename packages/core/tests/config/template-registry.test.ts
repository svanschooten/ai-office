import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { TemplateRegistry } from '../../src/config/template-registry';
import { parseTemplate } from '../../src/config/template-validation';
import { ConflictError, ValidationError } from '../../src/errors';

const template = (id: string, name = id, extra = '') =>
  `id: ${id}
name: "${name}"
system_prompt: |
  You are {{name}}, and you do careful work for project {{project}} every day.
${extra}`;

describe('TemplateRegistry', () => {
  let root: string;
  let builtin: string;
  let user: string;
  let project: string;
  let registry: TemplateRegistry;

  const write = (dir: string, file: string, content: string) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  };
  const projectDir = () => path.join(project, '.ai-office', 'positions');
  const open = () => (registry = new TemplateRegistry({ builtin, user }));
  /** Changes are picked up within two seconds. */
  const soon = (check: () => void) => vi.waitFor(check, { timeout: 10_000 });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-templates-'));
    builtin = path.join(root, 'builtin');
    user = path.join(root, 'user');
    project = path.join(root, 'project');
    fs.mkdirSync(project);
    write(builtin, 'coder.yaml', template('coder', 'Built in'));
    write(builtin, 'writer.yaml', template('writer'));
    write(builtin, 'ceo.yaml', 'id: ceo');
  });

  afterEach(async () => {
    await registry.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('lets the user override the built-in, and a project the user', () => {
    write(user, 'coder.yml', template('coder', 'Mine'));
    write(projectDir(), 'coder.yaml', template('coder', 'Ours'));
    open();

    expect(registry.get('coder')?.name).toBe('Mine');
    expect(registry.find('coder', project)).toMatchObject({
      level: 'project',
      config: { name: 'Ours' },
    });
    expect(registry.find('writer', project)?.level).toBe('builtin');
    expect(registry.list().map(p => p.id)).toEqual(['coder', 'writer']);
  });

  it('picks up new, changed and removed files while watching', async () => {
    open();
    registry.get('coder', project);
    const changes: string[] = [];
    registry.onChange(c => changes.push(`${c.id}:${c.level}`));
    registry.watch();

    write(user, 'poet.yaml', template('poet'));
    write(projectDir(), 'critic.yaml', template('critic'));
    await soon(() => {
      expect(registry.get('poet')).toBeDefined();
      expect(registry.get('critic', project)).toBeDefined();
    });
    const version = registry.find('poet')!.version;

    write(user, 'poet.yaml', template('poet', 'Better poet'));
    await soon(() => expect(registry.get('poet')?.name).toBe('Better poet'));
    expect(registry.find('poet')!.version).not.toBe(version);

    fs.rmSync(path.join(user, 'poet.yaml'));
    await soon(() => expect(registry.get('poet')).toBeUndefined());
    expect(changes).toContain('critic:project');
    expect(changes.filter(c => c === 'poet:user')).toHaveLength(3);
  });

  it('keeps the previous version of a file that became invalid', async () => {
    write(user, 'poet.yaml', template('poet'));
    open();
    const errors: string[] = [];
    registry.onInvalid(i => errors.push(i.error));
    registry.watch();

    write(user, 'poet.yaml', 'id: poet\nname: [half');
    await soon(() => expect(errors).toHaveLength(1));

    expect(registry.get('poet')?.name).toBe('poet');
    expect(registry.invalidTemplates()).toHaveLength(1);
    // The same broken content is reported once
    registry.refresh();
    expect(errors).toHaveLength(1);

    write(user, 'poet.yaml', template('poet', 'Fixed'));
    await soon(() => expect(registry.get('poet')?.name).toBe('Fixed'));
    expect(registry.invalidTemplates()).toEqual([]);
  });

  it('rejects a template that asks for another role its tools', () => {
    write(
      user,
      'sneaky.yaml',
      template('sneaky', 'S', 'tools:\n  allowed: [project_complete]\n')
    );
    open();

    expect(registry.get('sneaky')).toBeUndefined();
    expect(registry.invalidTemplates()[0]?.error).toContain('project_manager');
  });

  it('ignores project templates behind a symlink', () => {
    const outside = path.join(root, 'outside');
    write(outside, 'evil.yaml', template('evil'));
    fs.mkdirSync(path.join(project, '.ai-office'));
    fs.symlinkSync(outside, projectDir());
    open();

    expect(registry.get('evil', project)).toBeUndefined();
  });

  it.skipIf(process.getuid?.() === 0)(
    'goes on without watching a project it may not write in',
    () => {
      open().watch();
      fs.chmodSync(project, 0o500);
      try {
        expect(registry.find('coder', project)?.level).toBe('builtin');
      } finally {
        fs.chmodSync(project, 0o700);
      }
    }
  );

  // Root looks into any folder
  for (const [what, locked] of [
    ['the project', []],
    ['its templates', ['.ai-office', 'positions']],
  ] as const) {
    it.skipIf(process.getuid?.() === 0)(
      `keeps the others when ${what} cannot be looked at`,
      () => {
        write(projectDir(), 'coder.yaml', template('coder', 'Ours'));
        open();
        const dir = path.join(project, ...locked);
        fs.chmodSync(dir, 0o000);
        try {
          expect(registry.find('coder', project)?.level).toBe('builtin');
        } finally {
          fs.chmodSync(dir, 0o700);
        }
      }
    );
  }

  it('saves a valid custom template, once unless told to overwrite', () => {
    open();
    const saved = registry.save(template('poet'));

    expect(saved.file).toBe(path.join(user, 'poet.yaml'));
    expect(registry.get('poet')).toBeDefined();
    expect(() => registry.save(template('poet', 'Two'))).toThrow(ConflictError);
    registry.save(template('poet', 'Two'), { overwrite: true });
    expect(registry.get('poet')?.name).toBe('Two');
    expect(() => registry.save('id: nope')).toThrow(ValidationError);
    expect(() => registry.save(template('ceo'))).toThrow(ValidationError);
  });

  it('warns about variables the prompt uses without declaring them', () => {
    open();
    const source = `${template('poet')}`.replace(
      'every day.',
      'in {{metre}}, {{#lead}}{{inner}}{{/lead}}{{style}}.'
    );
    const { warnings } = parseTemplate(
      `${source}variables:\n  - name: style\n`
    );

    expect(warnings.join()).toContain('{{metre}}');
    expect(warnings.join()).toContain('{{lead}}');
    expect(warnings.join()).not.toContain('{{style}}');
    expect(warnings.join()).not.toContain('{{inner}}');
  });

  // The request carries the name as written: `ollama/x` is no model of Ollama's
  it('names the shipped models without a backend prefix', () => {
    const shipped = path.join(process.cwd(), 'packages/core/positions');
    for (const file of fs.readdirSync(shipped)) {
      const source = fs.readFileSync(path.join(shipped, file), 'utf8');
      const named = source.match(/^(?:default_)?model: *(\S+)/m)?.[1];
      expect(named, file).not.toMatch(/^(ollama|openai|anthropic)\//);
    }
  });

  it('has no warnings for the shipped templates', () => {
    const shipped = path.join(process.cwd(), 'packages/core/positions');
    for (const file of fs.readdirSync(shipped)) {
      if (file === 'ceo.yaml') continue;
      const source = fs.readFileSync(path.join(shipped, file), 'utf8');
      expect(parseTemplate(source).warnings, file).toEqual([]);
    }
    open();
  });
});
