/**
 * The daemons the CLI knows besides its own machine's: `contexts.yaml` in the
 * home folder. It holds tokens, so only its owner may read it.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as YAML from 'yaml';
import { z } from 'zod';
import { ConfigurationError, NotFoundError } from './errors';

/** The name that stands for the daemon on this machine. */
export const LOCAL_CONTEXT = 'local';

const ContextSchema = z.strictObject({
  url: z.url({ protocol: /^https?$/ }),
  token: z.string().min(1).optional(),
  fingerprint: z.string().min(1).optional(),
});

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

export class ContextStore {
  readonly file: string;

  constructor(home: string) {
    this.file = path.join(home, 'contexts.yaml');
  }

  read(): Contexts {
    let text: string;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { contexts: {} };
      }
      throw error;
    }
    const parsed = ContextsSchema.safeParse(YAML.parse(text) ?? {});
    if (!parsed.success) {
      throw new ConfigurationError(`${this.file} is not valid`);
    }
    return parsed.data;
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
  }
}
