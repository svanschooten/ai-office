import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  createReadFileTool,
  createWriteFileTool,
  createListFilesTool,
  createProjectDocTool,
} from '../../../src/tools/builtin/fileTools';

describe('File Tools (Sandboxed)', () => {
  const sandboxRoot = fs.mkdtempSync(
    path.join(fs.realpathSync(os.tmpdir()), 'ai-office-sandbox-')
  );

  beforeEach(() => {
    if (fs.existsSync(sandboxRoot)) {
      fs.rmSync(sandboxRoot, { recursive: true, force: true });
    }
    fs.mkdirSync(sandboxRoot, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(sandboxRoot)) {
      fs.rmSync(sandboxRoot, { recursive: true, force: true });
    }
  });

  describe('read_file', () => {
    it('should read a file within the sandbox', async () => {
      const tool = createReadFileTool(sandboxRoot);
      const filePath = path.join(sandboxRoot, 'test.txt');
      fs.writeFileSync(filePath, 'hello world');

      const result = await tool.execute({ path: 'test.txt' });
      expect(result.content).toBe('hello world');
    });

    it('numbers the lines of code, and write_file takes them out', async () => {
      const file = path.join(sandboxRoot, 'a.js');
      fs.writeFileSync(file, 'a();\nb();\nc();\n');
      const { content } = await createReadFileTool(sandboxRoot).execute({
        path: 'a.js',
      });
      expect(content).toBe('1| a();\n2| b();\n3| c();\n');

      const written = await createWriteFileTool(sandboxRoot).execute({
        path: 'a.js',
        content,
      });
      expect(written.note).toContain('Left out the line numbers');
      expect(fs.readFileSync(file, 'utf8')).toBe('a();\nb();\nc();\n');
    });

    it('should throw error if file is outside sandbox', async () => {
      const tool = createReadFileTool(sandboxRoot);
      await expect(tool.execute({ path: '../outside.txt' })).rejects.toThrow(
        'Access denied'
      );
    });

    it('should throw error if file does not exist', async () => {
      const tool = createReadFileTool(sandboxRoot);
      await expect(tool.execute({ path: 'nonexistent.txt' })).rejects.toThrow(
        'File not found'
      );
    });
  });

  describe('write_file', () => {
    it('adds to a file in append mode, and says when it replaced one', async () => {
      const tool = createWriteFileTool(sandboxRoot);
      expect(await tool.execute({ path: 'log.md', content: 'a\n' })).toEqual({
        success: true,
      });
      expect(
        await tool.execute({ path: 'log.md', content: 'b\n', mode: 'append' })
      ).toEqual({ success: true });
      expect(fs.readFileSync(path.join(sandboxRoot, 'log.md'), 'utf8')).toBe(
        'a\nb\n'
      );
      const replaced = await tool.execute({ path: 'log.md', content: 'c' });
      expect(replaced.note).toBe(
        "Replaced the existing log.md, which had 2 lines. To add to a file, use mode 'append'."
      );
    });

    it('points read_file at the project document tool for project.md', async () => {
      await expect(
        createReadFileTool(sandboxRoot).execute({ path: 'project.md' })
      ).rejects.toThrow('manage_project_doc');
    });

    it('should write a file within the sandbox', async () => {
      const tool = createWriteFileTool(sandboxRoot);
      await tool.execute({ path: 'new.txt', content: 'new content' });

      const filePath = path.join(sandboxRoot, 'new.txt');
      expect(fs.readFileSync(filePath, 'utf8')).toBe('new content');
    });

    it('should create directories if they do not exist', async () => {
      const tool = createWriteFileTool(sandboxRoot);
      await tool.execute({ path: 'subdir/test.txt', content: 'content' });

      const filePath = path.join(sandboxRoot, 'subdir', 'test.txt');
      expect(fs.existsSync(filePath)).toBe(true);
      expect(fs.readFileSync(filePath, 'utf8')).toBe('content');
    });

    it('should throw error if path is outside sandbox', async () => {
      const tool = createWriteFileTool(sandboxRoot);
      await expect(
        tool.execute({ path: '../../outside.txt', content: 'bad' })
      ).rejects.toThrow('Access denied');
    });
  });

  describe('list_files', () => {
    it('should list files in sandbox root', async () => {
      const tool = createListFilesTool(sandboxRoot);
      fs.writeFileSync(path.join(sandboxRoot, 'file1.txt'), '1');
      fs.writeFileSync(path.join(sandboxRoot, 'file2.txt'), '2');

      const result = await tool.execute({});
      expect(result.files).toContain('file1.txt');
      expect(result.files).toContain('file2.txt');
    });

    it('should list files in a subdirectory', async () => {
      const tool = createListFilesTool(sandboxRoot);
      const subdir = path.join(sandboxRoot, 'subdir');
      fs.mkdirSync(subdir);
      fs.writeFileSync(path.join(subdir, 'file3.txt'), '3');

      const result = await tool.execute({ path: 'subdir' });
      expect(result.files).toEqual(['file3.txt']);
    });

    it('should throw error if path is outside sandbox', async () => {
      const tool = createListFilesTool(sandboxRoot);
      await expect(tool.execute({ path: '..' })).rejects.toThrow(
        'Access denied'
      );
    });

    it('should throw error if directory does not exist', async () => {
      const tool = createListFilesTool(sandboxRoot);
      await expect(tool.execute({ path: 'nonexistent' })).rejects.toThrow(
        'Directory not found'
      );
    });
  });

  describe('manage_project_doc', () => {
    const projectMdPath = path.join(sandboxRoot, '.ai-office', 'project.md');
    const initialContent = `# Project\nID: 1\nStatus: proposed\n\n## Description\nTest\n\n## Plan\nInitial Plan\n\n## TODO\nInitial TODO`;

    beforeEach(() => {
      fs.mkdirSync(path.dirname(projectMdPath), { recursive: true });
      fs.writeFileSync(projectMdPath, initialContent);
    });

    it('should read the project document', async () => {
      const tool = createProjectDocTool(sandboxRoot);
      const result = await tool.execute({ action: 'read' });
      expect(result.content).toBe(initialContent);
    });

    it('should update the plan section', async () => {
      const tool = createProjectDocTool(sandboxRoot);
      const newPlan = '- Phase 1\n- Phase 2';
      await tool.execute({ action: 'update_plan', content: newPlan });

      const updatedContent = fs.readFileSync(projectMdPath, 'utf8');
      expect(updatedContent).toContain(`## Plan\n${newPlan}\n\n## TODO`);
    });

    it('should throw error if project.md does not exist', async () => {
      fs.unlinkSync(projectMdPath);
      const tool = createProjectDocTool(sandboxRoot);
      await expect(tool.execute({ action: 'read' })).rejects.toThrow(
        'Project document not found'
      );
    });
  });
});
