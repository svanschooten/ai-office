import { describe, it, expect, vi } from 'vitest';
import { createExecuteCodeTool } from '../src/worker/tools/codeTools';

describe('codeTools', () => {
  describe('execute_code', () => {
    it('should execute simple javascript and return result', async () => {
      const tool = createExecuteCodeTool();
      const result = await tool.execute({
        code: '1 + 1',
      });
      expect(result.result).toBe('2');
    });

    it('should capture stdout', async () => {
      const tool = createExecuteCodeTool();
      const result = await tool.execute({
        code: 'console.log("hello world"); 42',
      });
      expect(result.stdout).toContain('hello world');
      expect(result.result).toBe('42');
    });

    it('should have access to Math and other globals', async () => {
      const tool = createExecuteCodeTool();
      const result = await tool.execute({
        code: 'Math.sqrt(16)',
      });
      expect(result.result).toBe('4');
    });

    it('should not have access to fs by default', async () => {
      const tool = createExecuteCodeTool();
      const result = await tool.execute({
        code: 'require("fs")',
      });
      expect(result.stderr).toMatch(
        /Module fs is not allowed|require is not defined/
      );
    });

    it('should allow modules from allowlist', async () => {
      const tool = createExecuteCodeTool(['path']);
      const result = await tool.execute({
        code: 'const path = require("path"); path.join("a", "b")',
      });
      // Handle both windows and posix path separators for the test
      const expected = require('path').join('a', 'b');
      expect(result.result).toBe(expected);
    });

    it('should handle errors in code', async () => {
      const tool = createExecuteCodeTool();
      const result = await tool.execute({
        code: 'throw new Error("test error")',
      });
      expect(result.stderr).toContain('test error');
    });

    it('should handle timeout', async () => {
      const tool = createExecuteCodeTool([], 100);
      const result = await tool.execute({
        code: 'while(true) {}',
      });
      expect(result.stderr).toMatch(/Script execution timed out|timeout/);
    });
  });
});
