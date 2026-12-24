/**
 * Structured logger for AI.Office
 *
 * Provides level-based filtering and supports both JSON and text formats.
 * `pino` writes the JSON lines; text for a terminal is rendered here.
 */

import { AsyncLocalStorage } from 'async_hooks';
import chalk from 'chalk';
import { pino, type Logger as PinoLogger } from 'pino';
import { escapeJson, terminalSafe } from './terminal';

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

const MAX_LOGGED_STRING = 200;
/** Error messages and stack traces are kept much longer: they are what you debug with. */
const MAX_LOGGED_ERROR_STRING = 8_000;
const MAX_LOGGED_ARRAY_ITEMS = 20;
const MAX_LOGGED_OBJECT_KEYS = 50;
/** Hard cap on the serialized context of one log line. */
const MAX_LOGGED_CONTEXT = 16_000;

/**
 * Whether a key names a secret. Keys are compared without case, `_` and `-`,
 * so `api_key`, `apiKey` and `X-Api-Key` all match. Token counts
 * (`tokens`, `max_tokens`, `inputTokens`) are not secrets and do not match.
 */
export function isSensitiveKey(key: string): boolean {
  const k = key.toLowerCase().replace(/[_-]/g, '');
  return (
    k.endsWith('apikey') ||
    k.endsWith('token') ||
    k.endsWith('password') ||
    k.endsWith('passwd') ||
    k.endsWith('secret') ||
    k.endsWith('authorization') ||
    k === 'credential' ||
    k === 'credentials' ||
    k === 'cookie' ||
    k === 'setcookie'
  );
}

function truncateString(value: string, max: number): string {
  return value.length > max
    ? `${value.slice(0, max)}… [${value.length - max} more chars]`
    : value;
}

/** Redact secrets and shrink large values so logs stay small and safe. */
function sanitizeLogValue(
  key: string,
  value: unknown,
  inError: boolean
): unknown {
  if (key !== '' && isSensitiveKey(key)) return '[redacted]';
  if (typeof value === 'string') {
    const keep =
      inError && (key === 'stack' || key === 'message')
        ? MAX_LOGGED_ERROR_STRING
        : MAX_LOGGED_STRING;
    return truncateString(value, keep);
  }
  if (Array.isArray(value) && value.length > MAX_LOGGED_ARRAY_ITEMS) {
    return [
      ...value.slice(0, MAX_LOGGED_ARRAY_ITEMS),
      `… [${value.length - MAX_LOGGED_ARRAY_ITEMS} more items]`,
    ];
  }
  if (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    const keys = Object.keys(value);
    if (keys.length > MAX_LOGGED_OBJECT_KEYS) {
      const kept: Record<string, unknown> = {};
      for (const k of keys.slice(0, MAX_LOGGED_OBJECT_KEYS)) {
        kept[k] = (value as Record<string, unknown>)[k];
      }
      kept['…'] = `${keys.length - MAX_LOGGED_OBJECT_KEYS} more keys`;
      return kept;
    }
  }
  return value;
}

/** What an entry says itself: no field of the same name replaces it. */
const RESERVED_KEYS = ['timestamp', 'level', 'message'];

/** The child logger of the work running now, with its fields. */
const children = new AsyncLocalStorage<PinoLogger>();

/** Where lines go besides the console, e.g. the daemon's log files. */
export interface LogSink {
  /** One entry as a line of JSON. */
  write(line: string): void;
}

/**
 * Logger class for structured logging
 */
export class Logger {
  private static level: LogLevel = 'info';
  private static format: LogFormat = 'text';
  private static sink: LogSink | undefined;
  private static console = true;

  /** Writes each entry as a line of JSON to the sink and a JSON console. */
  private static readonly root = pino(
    {
      // Entries below the configured level never get here
      level: 'debug',
      base: null,
      messageKey: 'message',
      timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
      formatters: { level: label => ({ level: label }) },
    },
    { write: chunk => Logger.emit(chunk.trimEnd()) }
  );

  /**
   * Run `work` as a child of the current logger: every line logged during it,
   * however deep, carries `fields`, e.g. the worker, project and turn.
   * With `fresh`, the fields of the work it runs in are left out: a turn
   * started from inside another agent's turn is not that turn's.
   */
  public static child<T>(
    fields: Record<string, unknown>,
    work: () => T,
    options: { fresh?: boolean } = {}
  ): T {
    const parent =
      options.fresh === true ? this.root : (children.getStore() ?? this.root);
    return children.run(parent.child(this.fields(fields)), work);
  }

  /** Also write to `sink`; with `console: false`, only there. */
  public static writeTo(
    sink: LogSink | undefined,
    options: { console?: boolean } = {}
  ): void {
    this.sink = sink;
    this.console = options.console ?? true;
  }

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

  /** The context as JSON, sanitized and capped at MAX_LOGGED_CONTEXT characters. */
  private static serializeContext(context: Record<string, unknown>): {
    json: string;
    truncated: boolean;
  } {
    // Objects built from Errors: their message and stack are kept longer
    const errorObjects = new WeakSet<object>();
    let json: string;
    try {
      json = JSON.stringify(
        context,
        function (this: unknown, key: string, value: unknown) {
          if (value instanceof Error) {
            const plain = {
              name: value.name,
              message: value.message,
              stack: value.stack,
              ...(value as unknown as Record<string, unknown>),
            };
            errorObjects.add(plain);
            return plain;
          }
          const inError =
            typeof this === 'object' && this !== null && errorObjects.has(this);
          return sanitizeLogValue(key, value, inError);
        }
      );
    } catch (e) {
      json = JSON.stringify({ serialization_error: String(e) });
    }
    if (json.length > MAX_LOGGED_CONTEXT) {
      return {
        json: truncateString(json, MAX_LOGGED_CONTEXT),
        truncated: true,
      };
    }
    return { json, truncated: false };
  }

  private static formatContext(context?: Record<string, unknown>): string {
    if (!context) {
      return '';
    }
    return ' ' + this.serializeContext(context).json;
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

    const child = children.getStore();
    const json = this.format === 'json';

    if (this.sink !== undefined || (this.console && json)) {
      const bound = child?.bindings() ?? {};
      const fields = this.fields(context ?? {});
      // A field the child already carries would appear twice in the line
      for (const [key, value] of Object.entries(fields)) {
        if (bound[key] === value) delete fields[key];
      }
      (child ?? this.root)[level](fields, message);
    }
    if (!this.console || json) return;

    const timestamp = new Date().toISOString();
    // For the console only: much of it is what agents wrote
    const text = terminalSafe(message);
    const contextStr = escapeJson(
      this.formatContext(child ? { ...child.bindings(), ...context } : context)
    );
    if (useLevelColor) {
      const colorize = this.getColorizer(level);
      return console.log(
        `${chalk.gray(`[${timestamp}]`)} ${colorize(level.toUpperCase().padEnd(5))} ${text}${contextStr}`
      );
    }
    return console.log(
      `[${timestamp}] ${level.toUpperCase().padEnd(5)} ${text}${contextStr}`
    );
  }

  /** The context as the fields of an entry: redacted, shortened and capped. */
  private static fields(
    context: Record<string, unknown>
  ): Record<string, unknown> {
    const { json, truncated } = this.serializeContext(context);
    if (truncated) return { context_truncated: json };
    const fields = JSON.parse(json) as Record<string, unknown>;
    for (const key of RESERVED_KEYS) delete fields[key];
    return fields;
  }

  private static emit(line: string): void {
    if (this.sink !== undefined) {
      try {
        this.sink.write(line);
      } catch (error) {
        // A full disk must not take the office down; say so where possible
        process.stderr.write(`Can't write the log: ${String(error)}\n`);
      }
    }
    if (this.console && this.format === 'json') console.log(escapeJson(line));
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
