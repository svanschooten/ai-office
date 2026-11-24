import { promises as fs } from 'fs';
import * as path from 'path';
import { newId } from './ids';

/** Name of the human-readable project document inside `.ai-office`. */
const DOCUMENT_FILE = 'project.md';
/** Name of the machine-readable project manifest inside `.ai-office`. */
const MANIFEST_FILE = 'project.json';

export interface ProjectManifest {
  id: string;
  name: string;
  created: string;
}

interface Chunk {
  /** The `## Heading` line; absent for the preamble before the first one. */
  heading?: string;
  body: string;
}

/** `Answers (Fill in here)` and `answers` name the same section. */
function sectionKey(heading: string): string {
  return heading
    .replace(/^##\s*/, '')
    .replace(/\(.*?\)/g, '')
    .trim()
    .toLowerCase();
}

/**
 * A project document parsed into sections by `## ` heading. Unmodified
 * sections are written back exactly as read, so user edits and a different
 * heading order survive.
 */
export class ParsedDocument {
  private chunks: Chunk[] = [];

  constructor(text: string) {
    let current: Chunk = { body: '' };
    let inFence = false;
    const lines = text.split('\n');
    const bodyLines: string[] = [];
    // A body keeps the newline before the next heading, so rendering an
    // unmodified document reproduces it exactly.
    const flush = (more: boolean) => {
      current.body = bodyLines.join('\n') + (more ? '\n' : '');
      bodyLines.length = 0;
      this.chunks.push(current);
    };
    for (const line of lines) {
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
      if (!inFence && /^## /.test(line)) {
        flush(true);
        current = { heading: line.replace(/\s+$/, ''), body: '' };
      } else {
        bodyLines.push(line);
      }
    }
    flush(false);
  }

  private find(name: string): Chunk | undefined {
    const key = sectionKey(name);
    return this.chunks.find(
      c => c.heading !== undefined && sectionKey(c.heading) === key
    );
  }

  has(name: string): boolean {
    return this.find(name) !== undefined;
  }

  /** The trimmed body of a section, or undefined when it is missing. */
  get(name: string): string | undefined {
    return this.find(name)?.body.trim();
  }

  /** Replace a section's body, appending the section if it is missing. */
  set(name: string, body: string): void {
    const chunk = this.find(name);
    const text = `${body.trim()}\n`;
    if (chunk) {
      const last = chunk === this.chunks[this.chunks.length - 1];
      chunk.body = last ? text : `${text}\n`;
    } else {
      const previous = this.chunks[this.chunks.length - 1];
      if (previous) previous.body = previous.body.replace(/\n*$/, '\n\n');
      this.chunks.push({ heading: `## ${name}`, body: text });
    }
  }

  /** Set the `Status:` line of the header. */
  setStatus(status: string): void {
    const header = this.chunks[0];
    if (!header) return;
    if (/^Status: .*/m.test(header.body)) {
      header.body = header.body.replace(/^Status: .*/m, `Status: ${status}`);
    } else {
      const more = this.chunks.length > 1;
      header.body = header.body.replace(
        /\n*$/,
        `\nStatus: ${status}\n${more ? '\n' : ''}`
      );
    }
  }

  /** Tick the first unticked checkbox containing `label`. */
  tick(label: string): void {
    for (const chunk of this.chunks) {
      const re = new RegExp(
        `^(\\s*- )\\[ \\]( .*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`,
        'm'
      );
      if (re.test(chunk.body)) {
        chunk.body = chunk.body.replace(re, '$1[x]$2');
        return;
      }
    }
  }

  render(): string {
    return this.chunks
      .map(c => (c.heading === undefined ? c.body : `${c.heading}\n${c.body}`))
      .join('');
  }
}

/** Project ids whose documents are being written, to serialise writers. */
const locks = new Map<string, Promise<unknown>>();

/** Run `task` after every earlier task on the same key has finished. */
async function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  const tail = run.catch(() => undefined);
  locks.set(key, tail);
  try {
    return await run;
  } finally {
    if (locks.get(key) === tail) locks.delete(key);
  }
}

/** Write a file atomically: temp file in the same folder, then rename. */
async function writeAtomic(file: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${newId()}.tmp`;
  try {
    await fs.writeFile(temp, content, 'utf8');
    await fs.rename(temp, file);
  } catch (error) {
    await fs.rm(temp, { force: true });
    throw error;
  }
}

/**
 * The single writer of `<root>/.ai-office/project.md`. Every change is a
 * read-modify-write under a per-document lock, so concurrent updates to
 * different sections all survive.
 */
export class ProjectDocument {
  readonly path: string;
  readonly manifestPath: string;

  constructor(rootDirectory: string) {
    const dir = path.join(rootDirectory, '.ai-office');
    this.path = path.join(dir, DOCUMENT_FILE);
    this.manifestPath = path.join(dir, MANIFEST_FILE);
  }

  async exists(): Promise<boolean> {
    return fs.access(this.path).then(
      () => true,
      () => false
    );
  }

  /** The raw text, or undefined when there is no document. */
  async read(): Promise<string | undefined> {
    return fs
      .readFile(this.path, 'utf8')
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
  }

  /**
   * Change the document. `change` edits the parsed sections; a missing
   * document starts out empty. Returns whatever `change` returns.
   */
  async update<T = void>(
    change: (doc: ParsedDocument) => T | Promise<T>
  ): Promise<T> {
    return withLock(this.path, async () => {
      const doc = new ParsedDocument((await this.read()) ?? '');
      const result = await change(doc);
      await writeAtomic(this.path, doc.render());
      return result;
    });
  }

  /**
   * Replace the whole document with `render(existing)`, where `existing`
   * is the parsed current document (empty when there is none). Used for
   * the system-generated sections, which are rebuilt from the database
   * while human-written ones are carried over by the caller.
   */
  async regenerate(
    render: (existing: ParsedDocument) => string | Promise<string>
  ): Promise<void> {
    return withLock(this.path, async () => {
      const existing = new ParsedDocument((await this.read()) ?? '');
      await writeAtomic(this.path, await render(existing));
    });
  }

  /** Write `project.json`, which the CLI uses to find the project. */
  async writeManifest(manifest: ProjectManifest): Promise<void> {
    await writeAtomic(
      this.manifestPath,
      `${JSON.stringify(manifest, null, 2)}\n`
    );
  }
}

/** The project id recorded in `<root>/.ai-office/project.json`, if any. */
export async function readManifest(
  rootDirectory: string
): Promise<ProjectManifest | undefined> {
  try {
    const raw = await fs.readFile(
      path.join(rootDirectory, '.ai-office', MANIFEST_FILE),
      'utf8'
    );
    const parsed = JSON.parse(raw) as Partial<ProjectManifest>;
    return typeof parsed.id === 'string'
      ? (parsed as ProjectManifest)
      : undefined;
  } catch {
    return undefined;
  }
}
