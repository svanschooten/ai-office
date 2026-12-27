import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  DEFAULT_PLAN,
  ParsedDocument,
} from '@svanschooten/ai-office-core/project-document';
import {
  createMessagingTools,
  type MessagingToolsContext,
} from '../../../src/agents/worker/messaging-tools';
import { createProjectDocTool } from '../../../src/tools/builtin/fileTools';

describe('submit_plan', () => {
  let root: string;
  let file: string;
  const post = vi.fn(async () => 'm1');

  beforeEach(() => {
    post.mockClear();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'submit-plan-'));
    file = path.join(root, '.ai-office', 'project.md');
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(
      file,
      `# Project: X\n\n## Plan\n${DEFAULT_PLAN}\n\n## Tasks\nnone\n`
    );
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const submit = () => {
    const tool = createMessagingTools({
      config: () => ({ id: 'w1', name: 'Ann', root_directory: root }),
      post,
    } as unknown as MessagingToolsContext).submit_plan();
    return (tool.execute as any)({ planSummary: 'A haiku' }, {});
  };
  const write = (content: string) =>
    (createProjectDocTool(root).execute as any)(
      { action: 'update_plan', content },
      {}
    );

  it('refuses the placeholder, bare headings and a missing document', async () => {
    expect(await submit()).toMatchObject({
      success: false,
      message: expect.stringContaining('update_plan'),
    });
    await write('## Plan');
    expect((await submit()).success).toBe(false);
    fs.rmSync(file);
    expect((await submit()).success).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it('sees a plan written in the same step', async () => {
    const [, submitted] = await Promise.all([write('A haiku'), submit()]);
    expect(submitted.success).toBe(true);
  });

  it('submits a plan with headings, which the document keeps', async () => {
    await write('## Plan\n1. Write a haiku\n## Tasks\nOne writer');
    expect((await submit()).success).toBe(true);
    expect(post).toHaveBeenCalledOnce();
    const doc = new ParsedDocument(fs.readFileSync(file, 'utf8'));
    expect(doc.get('Plan')).toBe(
      '### Plan\n1. Write a haiku\n### Tasks\nOne writer'
    );
    expect(doc.get('Tasks')).toBe('none');
  });
});
