import { describe, it, expect } from 'vitest';
import { executionReport } from '../../src/cli/commands/doctor';

describe('doctor execution report', () => {
  it('shows the runner in use', () => {
    const lines = executionReport({
      configured: 'auto',
      runner: 'docker',
      version: '29.0.0',
      available: true,
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('OK (docker 29.0.0)');
  });

  it('shows the bwrap caveat', () => {
    const lines = executionReport({
      configured: 'bwrap',
      runner: 'bwrap',
      available: true,
      reason: 'bwrap has no memory, CPU or pids limits',
    });
    expect(lines[1]).toContain('no memory');
  });

  it('explains why execution is disabled', () => {
    const lines = executionReport({
      configured: 'auto',
      available: false,
      reason: 'No execution runner available (docker: not found)',
    });
    expect(lines.join('\n')).toMatch(
      /DISABLED[\s\S]*docker: not found[\s\S]*execute_code/
    );
  });
});
