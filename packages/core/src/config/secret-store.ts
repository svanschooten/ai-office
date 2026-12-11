/**
 * The keys the office keeps for the user, in `secrets.yaml` next to
 * `backends.yaml`: readable by the user alone (0600), never sent back
 * through the API. A key pasted in a client lands here, so `backends.yaml`
 * can be shared or committed without one.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import { z } from 'zod';
import { ConfigurationError } from '../errors';
import { Logger } from '../logger';
import { parseYamlDocument, writeFileAtomic } from './yaml-edit';

const SecretsSchema = z.object({
  backends: z
    .record(z.string(), z.object({ api_key: z.string().min(1) }).strict())
    .optional()
    .default({}),
});

const HEADER = `Keys AI.Office keeps for you, by backend id. Only your user can read this
file, and the API never shows what is in it. Set and remove keys with
\`ai-office backend connect\`, \`backend update --api-key\` or the web UI.
`;

/** Owner read and write only. */
const PRIVATE = 0o600;

export class SecretStore {
  private keys: Record<string, string> = {};
  /** When the file was read, to pick up a change made by hand. */
  private readAt: number | undefined;

  constructor(readonly filePath: string) {
    this.load();
  }

  /** The stored key of a backend, if any. */
  backendKey(id: string): string | undefined {
    this.refresh();
    return Object.hasOwn(this.keys, id) ? this.keys[id] : undefined;
  }

  /** Store a backend's key; the file is created with 0600. */
  setBackendKey(id: string, key: string): void {
    if (key === '') throw new ConfigurationError('An API key cannot be empty');
    this.write(doc =>
      doc.setIn(['backends', id], doc.createNode({ api_key: key }))
    );
  }

  /** Remove a backend's key; whether it had one. */
  removeBackendKey(id: string): boolean {
    if (this.backendKey(id) === undefined) return false;
    this.write(doc => {
      doc.deleteIn(['backends', id]);
    });
    return true;
  }

  private write(change: (doc: yaml.Document) => void): void {
    const doc = parseYamlDocument(this.source(), path.basename(this.filePath));
    doc.commentBefore ??= HEADER;
    change(doc);
    const next = SecretsSchema.parse(doc.toJS());
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    writeFileAtomic(this.filePath, doc.toString(), PRIVATE);
    this.set(next);
  }

  private source(): string {
    try {
      return fs.readFileSync(this.filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '';
      throw error;
    }
  }

  private refresh(): void {
    let mtime: number | undefined;
    try {
      mtime = fs.statSync(this.filePath).mtimeMs;
    } catch {
      mtime = undefined;
    }
    if (mtime !== this.readAt) this.load();
  }

  /** Read the file; a broken one keeps the keys read before, and says so. */
  private load(): void {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(this.filePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      this.keys = {};
      this.readAt = undefined;
      return;
    }
    this.readAt = stat.mtimeMs;
    if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
      // Others could read it: close it before using what is in it
      fs.chmodSync(this.filePath, PRIVATE);
      Logger.warn(`${this.filePath} was readable by others; it is 0600 now`);
    }
    try {
      const parsed = SecretsSchema.safeParse(
        yaml.parse(fs.readFileSync(this.filePath, 'utf8')) ?? {}
      );
      if (!parsed.success) {
        throw new Error(parsed.error.issues.map(i => i.message).join('; '));
      }
      this.set(parsed.data);
    } catch (error) {
      Logger.error(
        `Could not read ${this.filePath}; keeping the keys read before`,
        {
          error: error instanceof Error ? error.message : String(error),
        }
      );
    }
  }

  private set(data: z.output<typeof SecretsSchema>): void {
    this.keys = Object.fromEntries(
      Object.entries(data.backends).map(([id, { api_key }]) => [id, api_key])
    );
  }
}
