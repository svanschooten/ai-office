/**
 * The keys the office keeps for the user, in `secrets.yaml` next to
 * `backends.yaml`: readable by the user alone (0600), never sent back
 * through the API. A key pasted in a client lands here, so `backends.yaml`
 * can be shared or committed without one. The keys of search services and of
 * connections are kept here too.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import { z } from 'zod';
import { ConfigurationError } from '../errors';
import { Logger } from '../logger';
import { parseYamlDocument, writeFileAtomic, yamlProblem } from './yaml-edit';

const KeysSchema = z
  .record(z.string(), z.object({ api_key: z.string().min(1) }).strict())
  .optional()
  .default({});

const ClientSchema = z.object({
  client_id: z.string().min(1),
  client_secret: z.string().min(1),
});

const SecretsSchema = z.object({
  backends: KeysSchema,
  /** By search service, for `web_search`. */
  search: KeysSchema,
  /** By connection (ADR-033). */
  connections: KeysSchema,
  /** The user's own Google client, shared by the Google connections. */
  google_client: ClientSchema.optional(),
  /** By connection: a sign-in with Google, and the client that made it. */
  sign_ins: z
    .record(
      z.string(),
      ClientSchema.extend({
        service: z.string(),
        refresh_token: z.string().min(1),
        scopes: z.array(z.string()),
      })
    )
    .optional()
    .default({}),
  /** Says to push services that a notification is from this office (ADR-039). */
  web_push: z.object({ private_key: z.string().min(1) }).optional(),
});

export type GoogleClient = z.output<typeof ClientSchema>;
export type GoogleSignInKeys = z.output<
  typeof SecretsSchema
>['sign_ins'][string];

/** A part of the file: whose keys they are. */
type Section = 'backends' | 'search' | 'connections';

const HEADER = `Keys AI.Office keeps for you, by backend, search service and connection.
Only your user can read this file, and the API never shows what is in it. Set
and remove keys with \`ai-office backend connect\`, \`backend update --api-key\`,
\`web-search connect\`, \`connection add\` or the web UI. The sign-ins with Google
are here too, and the office's own key for notifications on your phone.
`;

/** Owner read and write only. */
const PRIVATE = 0o600;

const NO_KEYS = { backends: {}, search: {}, connections: {} };

export class SecretStore {
  private keys: Record<Section, Record<string, string>> = NO_KEYS;
  private google: GoogleClient | undefined;
  private signIns: Record<string, GoogleSignInKeys> = {};
  private webPush: string | undefined;
  /** When the file was read, to pick up a change made by hand. */
  private readAt: number | undefined;
  private wrong: string | undefined;

  constructor(readonly filePath: string) {
    this.load();
  }

  /** What is wrong with the file, so that the keys read before stay in use. */
  problem(): string | undefined {
    this.refresh();
    return this.wrong;
  }

  /** The stored key of a backend, if any. */
  backendKey(id: string): string | undefined {
    return this.key('backends', id);
  }

  /** Store a backend's key; the file is created with 0600. */
  setBackendKey(id: string, key: string): void {
    this.setKey('backends', id, key);
  }

  /** Remove a backend's key; whether it had one. */
  removeBackendKey(id: string): boolean {
    return this.removeKey('backends', id);
  }

  /** The stored key of a search service, if any. */
  searchKey(service: string): string | undefined {
    return this.key('search', service);
  }

  /** Store a search service's key; the file is created with 0600. */
  setSearchKey(service: string, key: string): void {
    this.setKey('search', service, key);
  }

  /** Remove a search service's key; whether it had one. */
  removeSearchKey(service: string): boolean {
    return this.removeKey('search', service);
  }

  /** The stored key of a connection, if any. */
  connectionKey(id: string): string | undefined {
    return this.key('connections', id);
  }

  /** Store a connection's key; the file is created with 0600. */
  setConnectionKey(id: string, key: string): void {
    this.setKey('connections', id, key);
  }

  /** Remove a connection's key; whether it had one. */
  removeConnectionKey(id: string): boolean {
    return this.removeKey('connections', id);
  }

  /** The user's Google client, if they gave one. */
  googleClient(): GoogleClient | undefined {
    this.refresh();
    return this.google;
  }

  setGoogleClient(client: GoogleClient): void {
    this.write(doc => doc.setIn(['google_client'], doc.createNode(client)));
  }

  removeGoogleClient(): void {
    if (this.googleClient() === undefined) return;
    this.write(doc => {
      doc.deleteIn(['google_client']);
    });
  }

  /** The sign-in of a connection, if it has one. */
  signIn(id: string): GoogleSignInKeys | undefined {
    this.refresh();
    return Object.hasOwn(this.signIns, id) ? this.signIns[id] : undefined;
  }

  /** The connections that are signed in. */
  signedIn(): string[] {
    this.refresh();
    return Object.keys(this.signIns);
  }

  setSignIn(id: string, keys: GoogleSignInKeys): void {
    this.write(doc => doc.setIn(['sign_ins', id], doc.createNode(keys)));
  }

  removeSignIn(id: string): void {
    if (this.signIn(id) === undefined) return;
    this.write(doc => {
      doc.deleteIn(['sign_ins', id]);
    });
  }

  /** The office's private key for push services, base64url, once it has one. */
  webPushKey(): string | undefined {
    this.refresh();
    return this.webPush;
  }

  setWebPushKey(key: string): void {
    this.write(doc =>
      doc.setIn(['web_push'], doc.createNode({ private_key: key }))
    );
  }

  /** Whose keys are here, for a list of what to enter again. */
  held(): string[] {
    this.refresh();
    const of = (section: Section, what: string) =>
      Object.keys(this.keys[section]).map(id => `${what} ${id}`);
    return [
      ...of('backends', 'backend'),
      ...of('search', 'search service'),
      ...of('connections', 'connection'),
      ...(this.google === undefined ? [] : ['your Google client']),
      ...Object.keys(this.signIns).map(id => `Google sign-in of ${id}`),
    ];
  }

  /**
   * Take out the keys of backends and connections that `stays` refuses, and
   * say whose they were. A file that can't be read is not passed over.
   */
  keepOnly(
    stays: (what: 'backend' | 'connection', id: string) => boolean
  ): string[] {
    const parsed = SecretsSchema.safeParse(
      parseYamlDocument(this.source(), path.basename(this.filePath)).toJS() ??
        {}
    );
    if (!parsed.success) {
      throw new ConfigurationError(
        `${path.basename(this.filePath)} is not as the office writes it`
      );
    }
    const { backends, connections, sign_ins: signIns } = parsed.data;
    const out: [place: string[], whose: string][] = [
      ...Object.keys(backends)
        .filter(id => !stays('backend', id))
        .map((id): [string[], string] => [['backends', id], `backend ${id}`]),
      ...Object.keys(connections)
        .filter(id => !stays('connection', id))
        .map((id): [string[], string] => [
          ['connections', id],
          `connection ${id}`,
        ]),
      ...Object.keys(signIns)
        .filter(id => !stays('connection', id))
        .map((id): [string[], string] => [
          ['sign_ins', id],
          `Google sign-in of ${id}`,
        ]),
    ];
    if (out.length > 0) {
      this.write(doc => {
        for (const [place] of out) doc.deleteIn(place);
      });
    }
    return out.map(([, whose]) => whose);
  }

  private key(section: Section, id: string): string | undefined {
    this.refresh();
    const keys = this.keys[section];
    return Object.hasOwn(keys, id) ? keys[id] : undefined;
  }

  private setKey(section: Section, id: string, key: string): void {
    if (key === '') throw new ConfigurationError('An API key cannot be empty');
    this.write(doc =>
      doc.setIn([section, id], doc.createNode({ api_key: key }))
    );
  }

  private removeKey(section: Section, id: string): boolean {
    if (this.key(section, id) === undefined) return false;
    this.write(doc => {
      doc.deleteIn([section, id]);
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
      this.keys = NO_KEYS;
      this.google = undefined;
      this.signIns = {};
      this.webPush = undefined;
      this.readAt = undefined;
      this.wrong = undefined;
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
      this.wrong = yamlProblem(error);
      Logger.error(
        `Could not read ${this.filePath}; keeping the keys read before`,
        { error: this.wrong }
      );
    }
  }

  private set(data: z.output<typeof SecretsSchema>): void {
    this.wrong = undefined;
    const keysOf = (section: Section) =>
      Object.fromEntries(
        Object.entries(data[section]).map(([id, { api_key }]) => [id, api_key])
      );
    this.google = data.google_client;
    this.signIns = data.sign_ins;
    this.webPush = data.web_push?.private_key;
    this.keys = {
      backends: keysOf('backends'),
      search: keysOf('search'),
      connections: keysOf('connections'),
    };
  }
}
