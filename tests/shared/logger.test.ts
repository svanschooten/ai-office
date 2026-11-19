import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Logger } from '../../src/shared/logger';
import chalk from 'chalk';

describe('Logger', () => {
  let consoleSpy: any;

  beforeEach(() => {
    consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    // Reset logger to default state if possible, though it's static
    Logger.configure({ level: 'info', format: 'text' });
    // Force chalk colors for testing
    chalk.level = 3;
  });

  afterEach(() => {
    consoleSpy.mockRestore();
  });

  it('should log info messages by default', () => {
    Logger.info('test message');
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('INFO'));
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('test message')
    );
    // Verify that it contains ANSI escape codes for coloring
    const call = consoleSpy.mock.calls[0][0];
    expect(call).toContain('\u001b');
  });

  it('should not log debug messages by default', () => {
    Logger.debug('debug message');
    expect(consoleSpy).not.toHaveBeenCalled();
  });

  it('should log debug messages when configured', () => {
    Logger.configure({ level: 'debug' });
    Logger.debug('debug message');
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('DEBUG'));
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('debug message')
    );
  });

  it('should log warn messages', () => {
    Logger.warn('warn message');
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('WARN'));
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('warn message')
    );
  });

  it('should log error messages', () => {
    Logger.error('error message');
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('ERROR'));
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('error message')
    );
  });

  it('should log in JSON format when configured', () => {
    Logger.configure({ format: 'json' });
    Logger.info('json message', { foo: 'bar' });

    expect(consoleSpy).toHaveBeenCalled();
    const call = consoleSpy.mock.calls[0][0];
    const parsed = JSON.parse(call);

    expect(parsed.level).toBe('info');
    expect(parsed.message).toBe('json message');
    expect(parsed.foo).toBe('bar');
    expect(parsed.timestamp).toBeDefined();
  });

  it('should include context in text format', () => {
    Logger.info('text message', { key: 'value' });
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('text message')
    );
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('{"key":"value"}')
    );
  });

  describe('Uncolored methods (*C)', () => {
    it('should log infoC without colors', () => {
      Logger.infoC('uncolored info');
      const call = consoleSpy.mock.calls[0][0];
      // Check that it doesn't contain ANSI escape codes (simple check for \u001b)
      expect(call).not.toContain('\u001b');
      expect(call).toContain('INFO');
      expect(call).toContain('uncolored info');
    });

    it('should log debugC without colors when configured', () => {
      Logger.configure({ level: 'debug' });
      Logger.debugC('uncolored debug');
      const call = consoleSpy.mock.calls[0][0];
      expect(call).not.toContain('\u001b');
      expect(call).toContain('DEBUG');
      expect(call).toContain('uncolored debug');
    });

    it('should log warnC without colors', () => {
      Logger.warnC('uncolored warn');
      const call = consoleSpy.mock.calls[0][0];
      expect(call).not.toContain('\u001b');
      expect(call).toContain('WARN');
      expect(call).toContain('uncolored warn');
    });

    it('should log errorC without colors', () => {
      Logger.errorC('uncolored error');
      const call = consoleSpy.mock.calls[0][0];
      expect(call).not.toContain('\u001b');
      expect(call).toContain('ERROR');
      expect(call).toContain('uncolored error');
    });
  });

  it('should use default color for unknown level', () => {
    // @ts-expect-error - testing invalid level for coverage
    Logger['log']('unknown' as any, 'unknown message');
    const call = consoleSpy.mock.calls[0][0];
    expect(call).toContain('UNKNOWN');
    expect(call).toContain('\u001b');
  });
});

describe('Logger redaction', () => {
  it('redacts secrets and truncates huge values', async () => {
    const { Logger } = await import('../../src/shared/logger');
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    Logger.configure({ level: 'debug', format: 'json' });
    Logger.info('tool call', {
      args: {
        content: 'x'.repeat(1_000_000),
        api_key: 'sk-secret',
        headers: { Authorization: 'Bearer abc' },
      },
    });
    const line = String(spy.mock.calls[0]![0]);
    spy.mockRestore();
    Logger.configure({ format: 'text' });
    expect(line.length).toBeLessThan(2048);
    expect(line).not.toContain('sk-secret');
    expect(line).not.toContain('Bearer abc');
  });
});
