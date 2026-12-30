/**
 * The daemons the CLI knows besides its own machine's: `cli.yaml` in the home
 * folder. It may hold tokens, so only its owner may read it.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';
import { z } from 'zod';
import { readCredentials } from './credentials';
import { ConfigurationError, NotFoundError } from './errors';

/** The name that stands for the daemon on this machine. */
export const LOCAL_CONTEXT = 'local';

const ContextSchema = z
  .strictObject({
    url: z.url({ protocol: /^https?$/ }),
    /** The token, or where to find it: at most one of the three. */
    token: z.string().min(1).optional(),
    token_env: z.string().min(1).optional(),
    token_file: z.string().min(1).optional(),
    fingerprint: z.string().min(1).optional(),
    /** Where its web UI is, for `open`. */
    web_url: z.url({ protocol: /^https?$/ }).optional(),
  })
  .refine(
    c =>
      [c.token, c.token_env, c.token_file].filter(t => t !== undefined)
        .length <= 1,
    'names more than one token'
  );

const ContextsSchema = z.strictObject({
  current: z.string().optional(),
  contexts: z.record(z.string(), ContextSchema).default({}),
});

export type Context = z.infer<typeof ContextSchema>;
export type Contexts = z.infer<typeof ContextsSchema>;

/** A certificate fingerprint as `AA:BB:…`, however it was written. */
export function normalizeFingerprint(value: string): string {
  const hex = value
    .trim()
    .replace(/^sha-?256[:=\s]/i, '')
    .replace(/[:\s]/g, '')
    .toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(hex)) {
    throw new ConfigurationError(
      'A fingerprint is the SHA-256 of the certificate: 64 hex digits'
    );
  }
  return hex.match(/../g)!.join(':');
}

/**
 * The token a context refers to. A reference that leads nowhere is an error:
 * the daemon would only say that there was no token.
 */
export function contextToken(
  context: Context,
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  if (context.token_env !== undefined) {
    const value = env[context.token_env];
    if (value === undefined || value === '') {
      throw new ConfigurationError(
        `The context's token is in ${context.token_env}, which is not set`
      );
    }
    return value;
  }
  if (context.token_file !== undefined) {
    const value = readCredentials(context.token_file);
    if (value === undefined) {
      throw new ConfigurationError(
        `The context's token file ${context.token_file} is missing or empty`
      );
    }
    return value;
  }
  return context.token;
}

function readIfAny(file: string): string | undefined {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export class ContextStore {
  readonly file: string;
  /** Where they were kept before; read until `cli.yaml` is written. */
  private readonly formerFile: string;

  constructor(home: string) {
    this.file = path.join(home, 'cli.yaml');
    this.formerFile = path.join(home, 'contexts.yaml');
  }

  read(): Contexts {
    // Missing one would send commands to this machine's daemon instead
    let file = this.file;
    let text = readIfAny(file);
    if (text === undefined) {
      file = this.formerFile;
      text = readIfAny(file);
    }
    if (text === undefined) return { contexts: {} };
    const parsed = ContextsSchema.safeParse(YAML.parse(text) ?? {});
    if (!parsed.success) {
      throw new ConfigurationError(`${file} is not valid`);
    }
    return parsed.data;
  }

  /** A context by name; undefined for this machine's daemon. */
  get(name: string): Context | undefined {
    if (name === LOCAL_CONTEXT) return undefined;
    const found = this.read().contexts[name];
    if (found === undefined) throw new NotFoundError('Context', name);
    return found;
  }

  /** The context in use; undefined for this machine's daemon. */
  current(): Context | undefined {
    const { current, contexts } = this.read();
    if (current === undefined) return undefined;
    const found = contexts[current];
    // Falling back to another daemon would send commands to the wrong one
    if (found === undefined) {
      throw new ConfigurationError(
        `The current context "${current}" is not in ${this.file}`
      );
    }
    return found;
  }

  /**
   * Add or replace a context; the first one becomes the current. Returns
   * whether it is now in use.
   */
  add(name: string, context: Context, use = false): boolean {
    if (name === LOCAL_CONTEXT) {
      throw new ConfigurationError(
        `"${LOCAL_CONTEXT}" stands for this machine's daemon`
      );
    }
    const parsed = ContextSchema.parse(context);
    if (parsed.fingerprint !== undefined) {
      if (!parsed.url.startsWith('https:')) {
        throw new ConfigurationError('Only an https URL has a fingerprint');
      }
      parsed.fingerprint = normalizeFingerprint(parsed.fingerprint);
    }
    if (
      parsed.web_url !== undefined &&
      new URL(parsed.web_url).pathname !== '/'
    ) {
      throw new ConfigurationError(
        'The address of a web UI is only a scheme, host and port'
      );
    }
    const all = this.read();
    const first = Object.keys(all.contexts).length === 0;
    all.contexts[name] = parsed;
    if (use || first) all.current = name;
    this.write(all);
    return all.current === name;
  }

  use(name: string): void {
    const all = this.read();
    if (name === LOCAL_CONTEXT) delete all.current;
    else if (all.contexts[name] === undefined) {
      throw new NotFoundError('Context', name);
    } else all.current = name;
    this.write(all);
  }

  remove(name: string): void {
    const all = this.read();
    if (all.contexts[name] === undefined) {
      throw new NotFoundError('Context', name);
    }
    delete all.contexts[name];
    if (all.current === name) delete all.current;
    this.write(all);
  }

  private write(contexts: Contexts): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temporary = `${this.file}.${process.pid}.tmp`;
    fs.rmSync(temporary, { force: true });
    fs.writeFileSync(temporary, YAML.stringify(contexts), {
      mode: 0o600,
      flag: 'wx',
    });
    fs.renameSync(temporary, this.file);
    // Not read any more, and it may hold a token that was replaced since
    fs.rmSync(this.formerFile, { force: true });
  }
}
