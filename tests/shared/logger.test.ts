import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Logger } from '../../src/shared/logger';
import chalk from 'chalk';

describe('Logger', () => {
  let consoleSpy: any;

  beforeEach(() => {
    consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    // Reset logger to default state if possible, though it's static
    Logger.configure({ level: 'info', format: 'text' });
  });

  afterEach(() => {
    consoleSpy.mockRestore();
  });

  it('should log info messages by default', () => {
    Logger.info('test message');
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('INFO'));
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('test message'));
  });

  it('should not log debug messages by default', () => {
    Logger.debug('debug message');
    expect(consoleSpy).not.toHaveBeenCalled();
  });

  it('should log debug messages when configured', () => {
    Logger.configure({ level: 'debug' });
    Logger.debug('debug message');
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('DEBUG'));
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('debug message'));
  });

  it('should log warn messages', () => {
    Logger.warn('warn message');
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('WARN'));
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('warn message'));
  });

  it('should log error messages', () => {
    Logger.error('error message');
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('ERROR'));
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('error message'));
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
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('text message'));
    expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('{"key":"value"}'));
  });
});
