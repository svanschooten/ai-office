import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ProjectManager } from '../../../src/agents/ceo/project-manager';
import {
  ParsedDocument,
  ProjectDocument,
  readManifest,
} from '@svanschooten/ai-office-core/project-document';
import type { Project } from '@svanschooten/ai-office-core/types';
import type { ProjectAnalysis } from '../../../src/agents/ceo/types';

// Only the document rendering is exercised; the collaborators are unused.
const manager = () =>
  new ProjectManager(
    ...(Array.from({ length: 6 }, () => ({})) as ConstructorParameters<
      typeof ProjectManager
    >)
  );

const analysis: ProjectAnalysis = {
  formal_name: 'Formal Name',
  details: 'Details v1',
  questions: ['Which colour?', 'How fast?'],
  team_composition: [{ position_id: 'coder', count: 1, reason: 'code' }],
} as ProjectAnalysis;

describe('ProjectManager project document', () => {
  let root: string;
  let project: Project;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-doc-'));
    project = {
      id: 'p1',
      description: 'Build it',
      questions: analysis.questions,
      rootDirectory: root,
      status: 'awaiting_team_approval',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    } as Project;
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('names the project after the analysis and records its creation time', async () => {
    await manager().createProjectDocument(project, analysis);
    const text = await new ProjectDocument(root).read();
    expect(text).toContain('# Project: Formal Name');
    expect(await readManifest(root)).toEqual({
      id: 'p1',
      name: 'Formal Name',
      created: '2026-01-01T00:00:00.000Z',
    });
  });

  it('keeps human- and agent-written sections when re-rendered', async () => {
    const pm = manager();
    await pm.createProjectDocument(project, analysis);
    const document = new ProjectDocument(root);
    await document.update(doc => {
      doc.set('Worker Questions', '- Can I use Rust?');
      doc.set('Answers (Fill in here)', 'Blue, fast.');
      doc.set('Plan', '1. Do it');
      doc.set('My Notes', 'keep me');
      doc.set(
        'Questions',
        doc.get('Questions')!.replace('[ ] Which colour?', '[x] Which colour?')
      );
    });

    await pm.updateProjectDocument(project, {
      ...analysis,
      details: 'Details v2',
    });

    const doc = new ParsedDocument((await document.read())!);
    expect(doc.get('Details')).toBe('Details v2');
    expect(doc.get('Worker Questions')).toBe('- Can I use Rust?');
    expect(doc.get('Answers')).toBe('Blue, fast.');
    expect(doc.get('Plan')).toBe('1. Do it');
    expect(doc.get('My Notes')).toBe('keep me');
    expect(doc.get('Questions')).toContain('- [x] Which colour?');
    expect(doc.get('Questions')).toContain('- [ ] How fast?');
    // Generated sections are replaced, not duplicated.
    expect(doc.sections().filter(s => s.key === 'details')).toHaveLength(1);
  });
});
