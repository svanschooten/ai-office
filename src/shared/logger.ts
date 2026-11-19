/**
 * Structured logger for AI.Office
 *
 * Provides level-based filtering and supports both JSON and text formats.
 */

import chalk from 'chalk';

/**
 * Log levels supported by the system
 */
export type LogLevel = 'error' | 'warn' | 'info' | 'debug';

/**
 * Log formats supported by the system
 */
export type LogFormat = 'json' | 'text';

/**
 * Log level priority mapping
 */
const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

const SENSITIVE_KEY = /api[_-]?key|authorization|token|password|secret|credential/i;
const MAX_LOGGED_STRING = 200;

/** Redact secrets and truncate long strings so logs stay small and safe. */
function sanitizeLogValue(key: string, value: unknown): unknown {
  if (key && SENSITIVE_KEY.test(key)) return '[redacted]';
  if (typeof value === 'string' && value.length > MAX_LOGGED_STRING) {
    return `${value.slice(0, MAX_LOGGED_STRING)}… [${value.length - MAX_LOGGED_STRING} more chars]`;
  }
  return value;
}

/**
 * Logger class for structured logging
 */
export class Logger {
  private static level: LogLevel = 'info';
  private static format: LogFormat = 'text';

  /**
   * Configure the logger with global settings
   * @param config Logging configuration from global config
   */
  public static configure(config?: {
    level?: LogLevel;
    format?: LogFormat;
  }): void {
    if (config?.level) {
      this.level = config.level;
    }
    if (config?.format) {
      this.format = config.format;
    }
  }

  /**
   * Log a debug message
   * @param message Log message
   * @param context Additional structured context
   */
  public static debug(
    message: string,
    context?: Record<string, unknown>
  ): void {
    this.log('debug', message, context);
  }

  /**
   * Log a colorized debug message, does not overwrite message color
   * @param message Log message
   * @param context Additional structured context
   */
  public static debugC(
    message: string,
    context?: Record<string, unknown>
  ): void {
    this.log('debug', message, context, false);
  }

  /**
   * Log an info message
   * @param message Log message
   * @param context Additional structured context
   */
  public static info(message: string, context?: Record<string, unknown>): void {
    this.log('info', message, context);
  }

  /**
   * Log a colorized info message, does not overwrite message color
   * @param message Log message
   * @param context Additional structured context
   */
  public static infoC(
    message: string,
    context?: Record<string, unknown>
  ): void {
    this.log('info', message, context, false);
  }

  /**
   * Log a warning message
   * @param message Log message
   * @param context Additional structured context
   */
  public static warn(message: string, context?: Record<string, unknown>): void {
    this.log('warn', message, context);
  }

  /**
   * Log a colorized warning message, does not overwrite message color
   * @param message Log message
   * @param context Additional structured context
   */
  public static warnC(
    message: string,
    context?: Record<string, unknown>
  ): void {
    this.log('warn', message, context, false);
  }

  /**
   * Log an error message
   * @param message Log message
   * @param context Additional structured context or error
   */
  public static error(
    message: string,
    context?: Record<string, unknown>
  ): void {
    this.log('error', message, context);
  }

  /**
   * Log a colorized error message, does not overwrite message color
   * @param message Log message
   * @param context Additional structured context or error
   */
  public static errorC(
    message: string,
    context?: Record<string, unknown>
  ): void {
    this.log('error', message, context, false);
  }

  private static formatContext(context?: Record<string, unknown>): string {
    if (!context) {
      return '';
    }

    try {
      return (
        ' ' +
        JSON.stringify(context, (_key, value: unknown) => {
          if (value instanceof Error) {
            return {
              name: value.name,
              message: value.message,
              stack: value.stack,
              ...(value as any),
            };
          }
          return sanitizeLogValue(_key, value);
        })
      );
    } catch (e) {
      return ` [Serialization error: ${String(e)}]`;
    }
  }

  /**
   * Internal logging implementation
   * @param level Log level
   * @param message Log message
   * @param context Additional structured context
   * @param useLevelColor Whether to use level-specific color for a message, defaults to true
   */
  private static log(
    level: LogLevel,
    message: string,
    context?: Record<string, unknown>,
    useLevelColor: boolean = true
  ): void {
    if (LOG_LEVEL_PRIORITY[level] < LOG_LEVEL_PRIORITY[this.level]) {
      return;
    }

    const timestamp = new Date().toISOString();

    if (this.format === 'json') {
      const logObj: any = {
        timestamp,
        level,
        message,
      };

      if (context) {
        // Deep copy/transform for JSON format too
        const processedContext = JSON.parse(this.formatContext(context).trim());
        Object.assign(logObj, processedContext);
      }

      return console.log(JSON.stringify(logObj));
    }

    const contextStr = this.formatContext(context);
    if (useLevelColor) {
      const colorize = this.getColorizer(level);
      return console.log(
        `${chalk.gray(`[${timestamp}]`)} ${colorize(level.toUpperCase().padEnd(5))} ${message}${contextStr}`
      );
    }
    return console.log(
      `[${timestamp}] ${level.toUpperCase().padEnd(5)} ${message}${contextStr}`
    );
  }

  /**
   * Get colorizer function for a log level
   * @param level Log level
   */
  private static getColorizer(level: LogLevel): (text: string) => string {
    switch (level) {
      case 'debug':
        return chalk.magenta;
      case 'info':
        return chalk.cyan;
      case 'warn':
        return chalk.yellow;
      case 'error':
        return chalk.red;
      default:
        return chalk.white;
    }
  }
}
