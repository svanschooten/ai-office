/**
 * The message templates of the office: those in the package
 * (`templates/messages/`), overridden by the user's
 * (`~/.ai-office/templates/messages/`), watched and reloaded.
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import { Logger } from '../logger';
import { ConfigurationError } from '../errors';
import { renderTemplate, templateVariables } from '../template-renderer';
import {
  MESSAGE_KINDS,
  MessageName,
  MessageRenderer,
  MessageTemplate,
  MessageTemplateSet,
} from '../message-templates';
import { packageRoot } from './defaults';
import { watchFolder } from './watch';
import { writeFileAtomic } from './yaml-edit';

export interface InvalidMessageTemplate {
  file: string;
  error: string;
  /** Of the content, so each broken edit is reported once. */
  hash: string;
}

/**
 * Check a template: valid Mustache, and for the office's own kinds, it shows
 * every required field. Returns it with its full list of fields.
 */
export function checkMessageTemplate(
  name: string,
  source: { fields?: string[] | undefined; template: string }
): MessageTemplate {
  const kind = Object.hasOwn(MESSAGE_KINDS, name)
    ? MESSAGE_KINDS[name as MessageName]
    : undefined;
  const required: readonly string[] = kind?.required ?? [];
  const fields = Array.from(new Set([...required, ...(source.fields ?? [])]));
  const used = templateVariables(source.template);
  const missing = required.filter(field => !used.includes(field));
  if (missing.length > 0) {
    throw new ConfigurationError(
      `Message "${name}" must show ${missing.map(f => `{{${f}}}`).join(', ')}`
    );
  }
  const bad = fields.filter(field => !/^[a-z][A-Za-z0-9_]*$/.test(field));
  if (bad.length > 0) {
    throw new ConfigurationError(
      `Message "${name}" has invalid field names: ${bad.join(', ')}`
    );
  }
  if (kind !== undefined) {
    const known = [...fields, ...kind.context];
    const unknown = used.filter(v => !known.includes(v));
    if (unknown.length > 0) {
      throw new ConfigurationError(
        `Message "${name}" uses ${unknown.map(v => `{{${v}}}`).join(', ')}, which it is not given; declare it in fields`
      );
    }
  }
  return { fields, template: source.template };
}

/** A template file: markdown, with optional `---` frontmatter for `fields`. */
export function parseMessageFile(
  name: string,
  source: string
): MessageTemplate {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source);
  let fields: string[] | undefined;
  if (match !== null) {
    const header = (yaml.parse(match[1]!) ?? {}) as { fields?: unknown };
    if (header.fields !== undefined) {
      if (
        !Array.isArray(header.fields) ||
        !header.fields.every(f => typeof f === 'string')
      ) {
        throw new ConfigurationError('fields must be a list of names');
      }
      fields = header.fields;
    }
  }
  const template = (match === null ? source : match[2]!).trim();
  if (template === '') throw new ConfigurationError('The template is empty');
  return checkMessageTemplate(name, { fields, template });
}

/** A template the office sends, as a client sees it. */
export interface MessageTemplateInfo {
  id: MessageName;
  /** `user` when the user's copy is used in place of the shipped one. */
  level: 'builtin' | 'user';
  file: string;
  /** What a sender gives: the required fields, then any the template adds. */
  fields: string[];
  /** Fields every version of this template must show. */
  required: string[];
  /** What the office fills in besides. */
  context: string[];
}

export interface MessageTemplateDetail extends MessageTemplateInfo {
  /** The file in use, frontmatter included. */
  source: string;
  /** The shipped version, to compare with or go back to. */
  builtin: string;
}

function isMessageName(name: string): name is MessageName {
  return Object.hasOwn(MESSAGE_KINDS, name);
}

export class MessageTemplates implements MessageRenderer {
  private readonly builtin = new Map<string, MessageTemplate>();
  private readonly user = new Map<string, MessageTemplate>();
  /** The text of each file in use, by path: the last valid one. */
  private readonly sources = new Map<string, string>();
  private readonly invalid = new Map<string, InvalidMessageTemplate>();
  private readonly listeners = new Set<(i: InvalidMessageTemplate) => void>();
  private watcher: { close(): Promise<void> } | undefined;
  private changes = 0;

  constructor(
    private readonly userDir?: string,
    private readonly builtinDir = path.join(
      packageRoot(),
      'templates',
      'messages'
    )
  ) {
    this.load(builtinDir, this.builtin);
    this.refresh();
  }

  get revision(): number {
    return this.changes;
  }

  fields(name: MessageName, own?: MessageTemplateSet): string[] {
    return this.find(name, own).fields;
  }

  render(
    name: MessageName,
    view: Record<string, unknown>,
    own?: MessageTemplateSet
  ): string {
    return renderTemplate(this.find(name, own).template, view).trim();
  }

  /** Every template the office sends, and where each comes from. */
  list(): MessageTemplateInfo[] {
    return (Object.keys(MESSAGE_KINDS) as MessageName[]).map(name =>
      this.info(name)
    );
  }

  /** One template with its source and the shipped one, or undefined. */
  detail(name: string): MessageTemplateDetail | undefined {
    if (!isMessageName(name)) return undefined;
    const info = this.info(name);
    const builtin = this.sources.get(this.builtinFile(name)) ?? '';
    return {
      ...info,
      // What the office uses: a file being edited into something invalid
      // keeps its last valid version, and that is what is shown
      source: this.sources.get(info.file) ?? builtin,
      builtin,
    };
  }

  /** Whether the user has a file for this template, valid or not. */
  hasOwnFile(name: string): boolean {
    return (
      this.userDir !== undefined &&
      isMessageName(name) &&
      fs.existsSync(path.join(this.userDir, `${name}.md`))
    );
  }

  /** Files that could not be read, with the reason. */
  invalidTemplates(): InvalidMessageTemplate[] {
    return Array.from(this.invalid.values());
  }

  /**
   * Check a template and save it as the user's, in place of the shipped one
   * from the next message on.
   */
  save(name: string, source: string): MessageTemplateInfo {
    const dir = this.userFolder();
    if (!isMessageName(name)) {
      throw new ConfigurationError(`There is no message template "${name}"`);
    }
    parseMessageFile(name, source);
    fs.mkdirSync(dir, { recursive: true });
    writeFileAtomic(path.join(dir, `${name}.md`), source, 0o644);
    this.refresh();
    return this.info(name);
  }

  /** Remove the user's copy, so the shipped template is used again. */
  reset(name: string): MessageTemplateInfo {
    const dir = this.userFolder();
    if (!isMessageName(name)) {
      throw new ConfigurationError(`There is no message template "${name}"`);
    }
    fs.rmSync(path.join(dir, `${name}.md`), { force: true });
    this.refresh();
    return this.info(name);
  }

  private info(name: MessageName): MessageTemplateInfo {
    const own = this.user.get(name);
    const template = own ?? this.builtin.get(name);
    const kind = MESSAGE_KINDS[name];
    return {
      id: name,
      level: own === undefined ? 'builtin' : 'user',
      file:
        own === undefined || this.userDir === undefined
          ? this.builtinFile(name)
          : path.join(this.userDir, `${name}.md`),
      fields: template?.fields ?? [...kind.required],
      required: [...kind.required],
      context: [...kind.context],
    };
  }

  private builtinFile(name: string): string {
    return path.join(this.builtinDir, `${name}.md`);
  }

  private userFolder(): string {
    if (this.userDir === undefined) {
      throw new ConfigurationError('These templates have no user folder');
    }
    return this.userDir;
  }

  /** Read the user's templates again. */
  refresh(): void {
    if (this.userDir !== undefined) this.load(this.userDir, this.user);
  }

  /** Told of invalid files; also of the ones found so far. */
  onInvalid(listener: (invalid: InvalidMessageTemplate) => void): void {
    this.listeners.add(listener);
    for (const invalid of this.invalid.values()) listener(invalid);
  }

  watch(): void {
    if (this.userDir === undefined) return;
    fs.mkdirSync(this.userDir, { recursive: true });
    this.watcher ??= watchFolder(
      this.userDir,
      file => file.endsWith('.md'),
      () => this.refresh()
    );
  }

  async close(): Promise<void> {
    const watcher = this.watcher;
    this.watcher = undefined;
    await watcher?.close();
  }

  /** The position's template, else the user's, else the package's. */
  private find(name: MessageName, own?: MessageTemplateSet): MessageTemplate {
    const positional = own?.[name];
    if (positional !== undefined) {
      return checkMessageTemplate(name, positional);
    }
    const template = this.user.get(name) ?? this.builtin.get(name);
    if (template === undefined) {
      throw new ConfigurationError(`There is no message template "${name}"`);
    }
    return template;
  }

  /** Read a folder; a file that became invalid keeps its last version. */
  private load(dir: string, into: Map<string, MessageTemplate>): void {
    let files: string[];
    try {
      files = fs
        .readdirSync(dir)
        .filter(f => f.endsWith('.md') && !f.startsWith('.'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      files = [];
    }
    const names = new Set(files.map(f => f.slice(0, -3)));
    for (const name of Array.from(into.keys())) {
      if (!names.has(name)) {
        into.delete(name);
        this.sources.delete(path.join(dir, `${name}.md`));
        this.changes++;
      }
    }
    // A broken file that is gone is no longer a problem
    for (const file of Array.from(this.invalid.keys())) {
      if (
        path.dirname(file) === dir &&
        !names.has(path.basename(file, '.md'))
      ) {
        this.invalid.delete(file);
      }
    }
    for (const name of names) {
      const file = path.join(dir, `${name}.md`);
      let source = '';
      try {
        source = fs.readFileSync(file, 'utf8');
        const template = parseMessageFile(name, source);
        const before = into.get(name);
        if (
          before?.template !== template.template ||
          before.fields.join() !== template.fields.join()
        ) {
          this.changes++;
        }
        into.set(name, template);
        this.sources.set(file, source);
        this.invalid.delete(file);
      } catch (error) {
        this.report(file, source, error);
      }
    }
  }

  private report(file: string, source: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    const hash = createHash('sha256')
      .update(source || message)
      .digest('hex')
      .slice(0, 16);
    if (this.invalid.get(file)?.hash === hash) return;
    const invalid = { file, error: message, hash };
    this.invalid.set(file, invalid);
    Logger.warn(`Skipping invalid message template ${file}`, {
      error: message,
    });
    for (const listener of this.listeners) listener(invalid);
  }
}

let packaged: MessageTemplates | undefined;

/** The package's templates alone, for code used without an office. */
export function builtinMessageTemplates(): MessageTemplates {
  packaged ??= new MessageTemplates();
  return packaged;
}
