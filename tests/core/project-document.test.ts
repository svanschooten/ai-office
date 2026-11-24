import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  ParsedDocument,
  ProjectDocument,
  readManifest,
} from '../../src/core/project-document';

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

  it('appends a missing section after a blank line', () => {
    const doc = new ParsedDocument('# T\n\n## Plan\np');
    doc.set('TODO', '- [ ] x');
    expect(doc.render()).toBe('# T\n\n## Plan\np\n\n## TODO\n- [ ] x\n');
  });

  it('ignores headings inside code fences', () => {
    const doc = new ParsedDocument('## Plan\n```\n## TODO\n```\n');
    expect(doc.has('TODO')).toBe(false);
  });

  it('sets the status and ticks a checkbox', () => {
    const doc = new ParsedDocument(SAMPLE);
    doc.setStatus('executing');
    doc.tick('Approve team');
    const out = doc.render();
    expect(out).toContain('Status: executing');
    expect(out).toContain('- [x] Approve team');
    expect(out).toContain('- [ ] Execute project');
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

  it('keeps going after a failed update', async () => {
    const doc = new ProjectDocument(root);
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
    await doc.update(d => d.set('Answers', 'mine'));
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
});
