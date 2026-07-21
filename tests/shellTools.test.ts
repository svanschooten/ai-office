import { describe, it, expect } from 'vitest';
import { createExecuteCommandTool } from '../src/worker/tools/shellTools';
import * as os from 'node:os';

describe('shellTools', () => {
  describe('execute_command', () => {
    const isWindows = os.platform() === 'win32';
    const lsCmd = isWindows ? 'dir' : 'ls';

    it('should execute allowed command and return output', async () => {
      const tool = createExecuteCommandTool([lsCmd]);
      const result = await tool.execute({
        command: lsCmd,
      });
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBeTruthy();
    });

    it('should reject non-allowed commands', async () => {
      const tool = createExecuteCommandTool([lsCmd]);
      const result = await tool.execute({
        command: 'whoami',
      });
      expect(result.stderr).toContain('Command whoami is not allowed');
    });

    it('should handle command arguments if allowed', async () => {
      const tool = createExecuteCommandTool(['echo']);
      const result = await tool.execute({
        command: 'echo',
        args: ['hello', 'world'],
      });
      // echo output might have a newline
      expect(result.stdout.trim()).toBe('hello world');
    });

    it('should handle command failure', async () => {
      const tool = createExecuteCommandTool([lsCmd]);
      const result = await tool.execute({
        command: lsCmd,
        args: ['non_existent_file_that_does_not_exist_at_all'],
      });
      // exitCode should be non-zero for failed command
      expect(result.exitCode).not.toBe(0);
      expect(result.stderr).toBeTruthy();
    });

    it('should handle timeout', async () => {
      // Use node with a long-running but simple script
      const tool = createExecuteCommandTool(['node'], 500);
      const result = await tool.execute({
        command: 'node',
        args: ['-e', 'setInterval(()=>1, 1000)'],
      });
      expect(result.stderr).toMatch(/timed out|timeout/i);
    });

    it('should respect working directory if provided', async () => {
      const tool = createExecuteCommandTool([lsCmd], 5000, os.tmpdir());
      const result = await tool.execute({
        command: lsCmd,
      });
      expect(result.exitCode).toBe(0);
      // It should at least run successfully in tmpdir
    });
  });
});
