import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  DEFAULT_PLAN,
  hasPlan,
  planVersion,
  ParsedDocument,
  ProjectDocument,
  readManifest,
} from '../src/project-document';

const SAMPLE = `# Project: X
ID: p1
Status: planning

## Description
Do things

## Plan
- a

## TODO
- [ ] Approve team
- [ ] Execute project
`;

describe('ParsedDocument', () => {
  it('round-trips an unmodified document exactly', () => {
    expect(new ParsedDocument(SAMPLE).render()).toBe(SAMPLE);
    expect(new ParsedDocument('no headings').render()).toBe('no headings');
  });

  it('finds sections regardless of order and heading suffix', () => {
    const doc = new ParsedDocument(
      '# T\n\n## TODO\n- [ ] x\n\n## Answers (Fill in here)\nyes\n\n## Plan\np\n'
    );
    expect(doc.get('answers')).toBe('yes');
    expect(doc.get('Plan')).toBe('p');
    expect(doc.get('todo')).toBe('- [ ] x');
  });

  it('replaces only the named section', () => {
    const doc = new ParsedDocument(SAMPLE);
    doc.set('Plan', '- b\n- c');
    expect(doc.render()).toBe(
      SAMPLE.replace('## Plan\n- a\n', '## Plan\n- b\n- c\n')
    );
  });

  it('keeps headings in the section they are written to', () => {
    const doc = new ParsedDocument(SAMPLE);
    doc.set(
      'Plan',
      '## Plan\n# All\n### Step\n###### Deep\n```sh\n## a comment\n```\n## TODO\nb'
    );
    const plan =
      '#### Plan\n### All\n##### Step\n###### Deep\n```sh\n## a comment\n```\n#### TODO\nb';
    const read = new ParsedDocument(doc.render());
    expect(read.get('Plan')).toBe(plan);
    expect(read.get('TODO')).toBe('- [ ] Approve team\n- [ ] Execute project');
    expect(read.sections()).toHaveLength(3);

    // Written again, it stays as it is
    read.set('Plan', plan);
    expect(read.get('Plan')).toBe(plan);
  });

  it('leaves headings alone that start no section', () => {
    const doc = new ParsedDocument(SAMPLE);
    for (const body of ['# A\n### B', '```\n## a\n```', '##no heading']) {
      doc.set('Plan', body);
      expect(new ParsedDocument(doc.render()).get('Plan')).toBe(body);
    }
  });

  it('appends a missing section after a blank line', () => {
    const doc = new ParsedDocument('# T\n\n## Plan\np');
    doc.set('TODO', '- [ ] x');
    expect(doc.render()).toBe('# T\n\n## Plan\np\n\n## TODO\n- [ ] x\n');
  });

  it('ignores headings inside code fences', () => {
    const doc = new ParsedDocument('## Plan\n```\n## TODO\n```\n');
    expect(doc.has('TODO')).toBe(false);
  });

  it('adds a status line to an empty header without a blank line', () => {
    const doc = new ParsedDocument('## Plan\np\n');
    doc.setStatus('planning');
    expect(doc.render()).toBe('Status: planning\n\n## Plan\np\n');
  });

  it('lists sections in order', () => {
    const doc = new ParsedDocument('# T\n\n## Plan\np\n\n## Notes (mine)\nn\n');
    expect(doc.sections()).toEqual([
      { name: 'Plan', key: 'plan', body: 'p' },
      { name: 'Notes (mine)', key: 'notes', body: 'n' },
    ]);
  });
});

describe('ProjectDocument', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'projdoc-'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('keeps concurrent updates to different sections', async () => {
    const doc = new ProjectDocument(root);
    await doc.regenerate(() => '# P\n');
    await doc.update(d => {
      d.setStatus('planning');
      d.set('Plan', 'start');
      d.set('TODO', '- [ ] one');
    });
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        doc.update(async d => {
          await new Promise(r => setTimeout(r, Math.random() * 5));
          d.set(i % 2 === 0 ? 'Plan' : 'TODO', `- [ ] v${i}`);
          d.set(`Note ${i}`, `n${i}`);
        })
      )
    );
    const parsed = new ParsedDocument((await doc.read())!);
    for (let i = 0; i < 20; i++) expect(parsed.get(`Note ${i}`)).toBe(`n${i}`);
    expect(parsed.get('Plan')).toBe('- [ ] v18');
    expect(parsed.get('TODO')).toBe('- [ ] v19');
    expect(fs.readdirSync(path.dirname(doc.path))).toEqual(['project.md']);
  });

  it('leaves a missing document alone', async () => {
    const doc = new ProjectDocument(root);
    let ran = false;
    expect(
      await doc.update(() => {
        ran = true;
      })
    ).toBeUndefined();
    expect(ran).toBe(false);
    expect(await doc.exists()).toBe(false);
  });

  it('shares one lock between relative and absolute roots', async () => {
    const cwd = process.cwd();
    process.chdir(root);
    try {
      const relative = new ProjectDocument('.');
      const absolute = new ProjectDocument(root);
      expect(relative.path).toBe(absolute.path);
    } finally {
      process.chdir(cwd);
    }
  });

  it('refuses a symlinked project.md or .ai-office', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
    try {
      fs.writeFileSync(path.join(outside, 'secret'), 'secret\n');
      fs.mkdirSync(path.join(root, '.ai-office'));
      fs.symlinkSync(
        path.join(outside, 'secret'),
        path.join(root, '.ai-office', 'project.md')
      );
      const doc = new ProjectDocument(root);
      await expect(doc.read()).rejects.toThrow(/symlink/);
      await expect(doc.update(d => d.set('Plan', 'x'))).rejects.toThrow(
        /symlink/
      );

      const other = fs.mkdtempSync(path.join(os.tmpdir(), 'projdoc-'));
      fs.symlinkSync(outside, path.join(other, '.ai-office'));
      await expect(
        new ProjectDocument(other).regenerate(() => 'x')
      ).rejects.toThrow(/symlink/);
      fs.rmSync(other, { recursive: true, force: true });
      expect(fs.readFileSync(path.join(outside, 'secret'), 'utf8')).toBe(
        'secret\n'
      );
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it('refuses a hard-linked project.md', async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
    try {
      fs.writeFileSync(path.join(outside, 'secret'), 'secret\n');
      fs.mkdirSync(path.join(root, '.ai-office'));
      fs.linkSync(
        path.join(outside, 'secret'),
        path.join(root, '.ai-office', 'project.md')
      );
      await expect(new ProjectDocument(root).read()).rejects.toThrow(
        /hard-linked/
      );
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it('keeps going after a failed update', async () => {
    const doc = new ProjectDocument(root);
    await doc.regenerate(() => '# P\n');
    await expect(
      doc.update(() => {
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
    await doc.update(d => d.set('Plan', 'ok'));
    expect(new ParsedDocument((await doc.read())!).get('Plan')).toBe('ok');
  });

  it('regenerates from existing sections', async () => {
    const doc = new ProjectDocument(root);
    await doc.regenerate(() => '## Answers\nmine\n');
    await doc.regenerate(
      existing => `# New\n\n## Answers\n${existing.get('answers')}\n`
    );
    expect(await doc.read()).toBe('# New\n\n## Answers\nmine\n');
  });

  it('writes and reads the manifest', async () => {
    const doc = new ProjectDocument(root);
    expect(await readManifest(root)).toBeUndefined();
    await doc.writeManifest({ id: 'p1', name: 'X', created: 'now' });
    expect(await readManifest(root)).toEqual({
      id: 'p1',
      name: 'X',
      created: 'now',
    });
  });

  it('writes over the empty manifest the sandbox leaves', async () => {
    fs.mkdirSync(path.join(root, '.ai-office'));
    fs.writeFileSync(path.join(root, '.ai-office', 'project.json'), '');
    expect(await readManifest(root)).toBeUndefined();
    const manifest = { id: 'p1', name: 'X', created: 'now' };
    await new ProjectDocument(root).writeManifest(manifest);
    expect(await readManifest(root)).toEqual(manifest);
  });

  it('keeps the created time when the manifest is rewritten', async () => {
    const doc = new ProjectDocument(root);
    await doc.writeManifest({ id: 'p1', name: 'X', created: 'first' });
    await doc.writeManifest({ id: 'p1', name: 'Y', created: 'second' });
    expect(await readManifest(root)).toEqual({
      id: 'p1',
      name: 'Y',
      created: 'first',
    });
  });
});

describe('planVersion', () => {
  it('is that of the text, whatever is around it', () => {
    expect(planVersion(' 1. Build\n')).toBe(planVersion('1. Build'));
    expect(planVersion('1. Build')).not.toBe(planVersion('1. Test'));
    expect(planVersion(undefined)).toBe(planVersion(''));
  });
});

describe('hasPlan', () => {
  it('takes no plan for one that is missing, bare headings or the placeholder', () => {
    for (const none of [
      undefined,
      '',
      ' \n',
      '### Plan\n\n### Steps',
      DEFAULT_PLAN,
    ]) {
      expect(hasPlan(none)).toBe(false);
    }
    expect(hasPlan('### Plan\n1. Write a haiku')).toBe(true);
    expect(hasPlan('Write a haiku')).toBe(true);
  });
});
