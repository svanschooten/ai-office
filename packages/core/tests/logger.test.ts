import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Logger } from '../src/logger';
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

  describe('what others wrote, on the console', () => {
    const evil = 'a\u001b[2Jb\u009b2J\u202ec';
    const drives = /[\u001b\u009b\u202e]/;

    it('does not drive the terminal as text', () => {
      Logger.infoC(evil, { note: evil });
      const line = consoleSpy.mock.calls[0][0] as string;
      expect(line).toContain('a?[2Jb?2J?c');
      expect(line).not.toMatch(drives);
    });

    it('is escaped as JSON, and left as it is in the log file', () => {
      const written: string[] = [];
      Logger.configure({ format: 'json' });
      Logger.writeTo({ write: line => written.push(line) });
      try {
        Logger.info(evil, { note: evil });
      } finally {
        Logger.writeTo(undefined);
      }
      const line = consoleSpy.mock.calls[0][0] as string;
      expect(line).not.toMatch(drives);
      expect(JSON.parse(line)).toMatchObject({ message: evil, note: evil });
      expect(written[0]).toContain('\u009b');
    });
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
    const { Logger } = await import('../src/logger');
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

describe('Logger redaction details', () => {
  async function logLine(
    context: Record<string, unknown>,
    format: 'json' | 'text' = 'json'
  ): Promise<string> {
    const { Logger } = await import('../src/logger');
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    Logger.configure({ level: 'debug', format });
    Logger.error('x', context);
    const line = String(spy.mock.calls[0]![0]);
    spy.mockRestore();
    Logger.configure({ format: 'text' });
    return line;
  }

  it('keeps error messages and stack traces intact', async () => {
    const error = new Error('m'.repeat(1000));
    const line = await logLine({ error });
    const parsed = JSON.parse(line);
    expect(parsed.error.message).toBe('m'.repeat(1000));
    expect(parsed.error.stack).toBe(error.stack);
  });

  it('still truncates other long strings next to an error', async () => {
    const error = Object.assign(new Error('boom'), {
      responseBody: 'b'.repeat(5000),
      apiKey: 'sk-secret',
    });
    const parsed = JSON.parse(await logLine({ error }));
    expect(parsed.error.responseBody.length).toBeLessThan(300);
    expect(parsed.error.apiKey).toBe('[redacted]');
  });

  it('does not redact token counts', async () => {
    const parsed = JSON.parse(
      await logLine({
        tokens: 12,
        max_tokens: 100,
        inputTokens: 5,
        tokenCount: 3,
        accessToken: 'secret-1',
        refresh_token: 'secret-2',
        'X-Api-Key': 'secret-3',
        client_secret: 'secret-4',
      })
    );
    expect(parsed).toMatchObject({
      tokens: 12,
      max_tokens: 100,
      inputTokens: 5,
      tokenCount: 3,
      accessToken: '[redacted]',
      refresh_token: '[redacted]',
      'X-Api-Key': '[redacted]',
      client_secret: '[redacted]',
    });
  });

  it('keeps logs small for huge arrays and objects', async () => {
    const many = Array.from({ length: 10_000 }, (_, i) => `file-${i}.ts`);
    const wide = Object.fromEntries(many.map(k => [k, k]));
    for (const format of ['json', 'text'] as const) {
      const line = await logLine({ args: { files: many, wide } }, format);
      expect(line.length).toBeLessThan(4096);
    }
  });

  it('caps the whole context and keeps JSON lines parseable', async () => {
    const deep = Array.from({ length: 20 }, () =>
      Array.from({ length: 20 }, () => 'x'.repeat(150))
    );
    const line = await logLine({ deep });
    expect(line.length).toBeLessThan(17_000);
    expect(JSON.parse(line).context_truncated).toEqual(expect.any(String));
  });
});

describe('Logger children and sinks', () => {
  afterEach(() => {
    Logger.writeTo(undefined);
    Logger.configure({ level: 'info', format: 'text' });
  });

  it('tags every line of a piece of work, also after it waited', async () => {
    const lines: string[] = [];
    Logger.writeTo(
      { write: line => void lines.push(line) },
      { console: false }
    );
    await Logger.child({ workerId: 'w1', projectId: 'p1' }, () =>
      Logger.child({ turnId: 't1' }, async () => {
        await new Promise(resolve => setTimeout(resolve, 1));
        Logger.info('inside', { apiKey: 'sk-secret' });
      })
    );
    Logger.info('outside');

    const [inside, outside] = lines.map(line => JSON.parse(line));
    expect(inside).toMatchObject({
      level: 'info',
      message: 'inside',
      workerId: 'w1',
      projectId: 'p1',
      turnId: 't1',
      apiKey: '[redacted]',
    });
    expect(outside).not.toHaveProperty('workerId');
  });

  it('starts a fresh piece of work without the fields of the one it began in', () => {
    const lines: string[] = [];
    Logger.writeTo(
      { write: line => void lines.push(line) },
      { console: false }
    );
    // A manager's turn wakes the writer, whose turn runs inside it
    Logger.child({ workerId: 'manager', turnId: 't1' }, () =>
      Logger.child(
        { workerId: 'writer', turnId: 't2' },
        () => Logger.info('writing'),
        { fresh: true }
      )
    );

    expect(lines[0]!.match(/"workerId"/g)).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      workerId: 'writer',
      turnId: 't2',
    });
  });

  it('writes each field once, whatever the context repeats', () => {
    const lines: string[] = [];
    Logger.writeTo(
      { write: line => void lines.push(line) },
      { console: false }
    );
    Logger.child({ projectId: 'p1' }, () =>
      Logger.info('100% %s done', {
        projectId: 'p1',
        level: 'loud',
        message: 'other',
      })
    );

    expect(lines[0]!.match(/"projectId"/g)).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual({
      level: 'info',
      timestamp: expect.any(String),
      projectId: 'p1',
      message: '100% %s done',
    });
  });

  it('redacts the fields a child carries', () => {
    const lines: string[] = [];
    Logger.writeTo(
      { write: line => void lines.push(line) },
      { console: false }
    );
    Logger.child({ apiKey: 'sk-secret' }, () => Logger.info('x'));

    expect(lines[0]).not.toContain('sk-secret');
  });

  it('carries on when the sink fails', () => {
    const stderr = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true);
    Logger.writeTo(
      {
        write: () => {
          throw new Error('disk full');
        },
      },
      { console: false }
    );
    expect(() => Logger.info('x')).not.toThrow();
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('disk full'));
    stderr.mockRestore();
  });
});
