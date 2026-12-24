import { createHash } from 'crypto';
import { constants, promises as fs } from 'fs';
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

/** What the Plan section says until a project manager writes one. */
export const DEFAULT_PLAN = '*Plan will be generated after team approval.*';

/** Whether a Plan section holds a plan: more than headings or the placeholder. */
export function hasPlan(section: string | undefined): boolean {
  const text = (section ?? '').replace(/^#{1,6}(\s.*)?$/gm, '').trim();
  return text !== '' && text !== DEFAULT_PLAN;
}

/** Names what a Plan section says, so that an answer can say which it is to. */
export function planVersion(section: string | undefined): string {
  return createHash('sha256')
    .update((section ?? '').trim())
    .digest('base64url')
    .slice(0, 27);
}

interface Chunk {
  /** The `## Heading` line; absent for the preamble before the first one. */
  heading?: string;
  body: string;
}

/** `Answers (Fill in here)` and `answers` name the same section. */
export function sectionKey(heading: string): string {
  return heading
    .replace(/^##\s*/, '')
    .replace(/\(.*?\)/g, '')
    .trim()
    .toLowerCase();
}

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^(#{1,6})(?=\s|$)/;

/**
 * A `## ` line in a section's body would start a section of its own when the
 * document is read again. All headings of such a body go down as many levels
 * as it takes to keep the highest one under the section's.
 */
function nestHeadings(body: string): string {
  const lines = body.split('\n');
  let inFence = false;
  const levels = lines.map(line => {
    if (FENCE.test(line)) inFence = !inFence;
    return inFence ? undefined : HEADING.exec(line)?.[1]?.length;
  });
  if (!lines.some((line, i) => levels[i] === 2 && line.startsWith('## '))) {
    return body;
  }
  const down = 3 - Math.min(...levels.filter(level => level !== undefined));
  return lines
    .map((line, i) => {
      const level = levels[i];
      return level === undefined
        ? line
        : '#'.repeat(Math.min(level + down, 6)) + line.slice(level);
    })
    .join('\n');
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
      if (FENCE.test(line)) inFence = !inFence;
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

  /** Every `## ` section in document order, with its trimmed body. */
  sections(): { name: string; key: string; body: string }[] {
    return this.chunks
      .filter((c): c is Required<Chunk> => c.heading !== undefined)
      .map(c => ({
        name: c.heading.replace(/^##\s*/, ''),
        key: sectionKey(c.heading),
        body: c.body.trim(),
      }));
  }

  /** The trimmed body of a section, or undefined when it is missing. */
  get(name: string): string | undefined {
    return this.find(name)?.body.trim();
  }

  /**
   * Replace a section's body, appending the section if it is missing. The
   * body stays one section, whatever headings it has.
   */
  set(name: string, body: string): void {
    const chunk = this.find(name);
    const text = `${nestHeadings(body.trim())}\n`;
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
    const more = this.chunks.length > 1 ? '\n' : '';
    if (/^Status: .*/m.test(header.body)) {
      header.body = header.body.replace(/^Status: .*/m, `Status: ${status}`);
    } else if (header.body.trim() === '') {
      header.body = `Status: ${status}\n${more}`;
    } else {
      header.body = header.body.replace(/\n*$/, `\nStatus: ${status}\n${more}`);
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
 * different sections all survive. The lock is per process: every writer
 * (CEO, project manager, workers' `manage_project_doc`) runs in the daemon.
 */
export class ProjectDocument {
  readonly path: string;
  readonly manifestPath: string;
  private readonly dir: string;

  constructor(rootDirectory: string) {
    // Resolved so every writer of the same document shares one lock key.
    this.dir = path.join(path.resolve(rootDirectory), '.ai-office');
    this.path = path.join(this.dir, DOCUMENT_FILE);
    this.manifestPath = path.join(this.dir, MANIFEST_FILE);
  }

  /**
   * Refuse a `.ai-office` folder or `project.md` that is a symlink, or a
   * hard-linked `project.md`: either could make a read or write reach a
   * file outside the project.
   */
  private async guard(): Promise<void> {
    for (const [target, isDir] of [
      [this.dir, true],
      [this.path, false],
    ] as const) {
      const stat = await fs.lstat(target).catch(() => undefined);
      if (!stat) continue;
      if (stat.isSymbolicLink()) {
        throw new Error(`Refusing to follow a symlink at ${target}`);
      }
      if (!isDir && stat.nlink > 1) {
        throw new Error(`Refusing a hard-linked ${target}`);
      }
    }
  }

  async exists(): Promise<boolean> {
    return fs.access(this.path).then(
      () => true,
      () => false
    );
  }

  /** The raw text, or undefined when there is no document. */
  async read(): Promise<string | undefined> {
    await this.guard();
    return fs
      .readFile(this.path, 'utf8')
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
  }

  /** Like `read`, once the changes asked for before it are written. */
  async readLatest(): Promise<string | undefined> {
    return withLock(this.path, () => this.read());
  }

  /**
   * Change the document. `change` edits the parsed sections. A missing
   * document is left alone: `change` doesn't run and the result is
   * undefined. Use `regenerate` to create one.
   */
  async update<T = void>(
    change: (doc: ParsedDocument) => T | Promise<T>
  ): Promise<T | undefined> {
    return withLock(this.path, async () => {
      const text = await this.read();
      if (text === undefined) return undefined;
      const doc = new ParsedDocument(text);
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

  /**
   * Write `project.json`, which the CLI uses to find the project. An
   * existing manifest for the same project keeps its `created` time.
   */
  async writeManifest(manifest: ProjectManifest): Promise<void> {
    await withLock(this.manifestPath, async () => {
      await this.guard();
      const previous = await readManifest(path.dirname(this.dir));
      const created =
        previous?.id === manifest.id ? previous.created : manifest.created;
      await writeAtomic(
        this.manifestPath,
        `${JSON.stringify({ ...manifest, created }, null, 2)}\n`
      );
    });
  }
}

/** Anything else, such as a named pipe, could keep a reader waiting. */
async function readRegularFile(file: string): Promise<string> {
  // Without it, opening a pipe already waits for a writer
  const handle = await fs.open(
    file,
    constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)
  );
  try {
    if (!(await handle.stat()).isFile()) throw new Error('Not a file');
    return await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
}

/** The project id recorded in `<root>/.ai-office/project.json`, if any. */
export async function readManifest(
  rootDirectory: string
): Promise<ProjectManifest | undefined> {
  try {
    const raw = await readRegularFile(
      path.join(rootDirectory, '.ai-office', MANIFEST_FILE)
    );
    const parsed = JSON.parse(raw) as Partial<ProjectManifest>;
    return typeof parsed.id === 'string'
      ? (parsed as ProjectManifest)
      : undefined;
  } catch {
    return undefined;
  }
}
