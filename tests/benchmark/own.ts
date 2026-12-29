/**
 * The user's own office in the benchmark: what tells its workers how to work,
 * and the models they use. It is copied into the temporary office, so the
 * office itself is only read. The tests keep their own settings (limits, the
 * sandbox), or results would say nothing.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import {
  DEFAULT_URLS,
  findProvider,
} from '@svanschooten/ai-office-core/config/providers';
import { BackendsConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import { isPrivateAddress } from '@svanschooten/ai-office-daemon/tools/web-guard';
import { isIP } from 'net';
import { CEO } from './positions';
import { type Swap, Refused } from './swap';

const SHIPPED = path.resolve(__dirname, '../../packages/core/positions');

/** What is copied, besides the backends and their keys. */
const GUIDANCE = [
  { dir: 'positions', pattern: /\.yaml$/ },
  { dir: 'playbooks', pattern: /\.md$/ },
  { dir: 'templates/messages', pattern: /\.md$/ },
];

type Backend = ReturnType<
  typeof BackendsConfigSchema.parse
>['backends'][string];
type Values = Record<string, unknown>;

/** The model a position works with, and what serves it. */
export interface Assignment {
  position: string;
  backend: string;
  model: string;
}

export interface OwnOffice {
  home: string;
  backends: Record<string, Backend>;
  assignments: Assignment[];
  /** What of `config.yaml` goes along: the choice of models. */
  config: Values;
}

const read = (file: string): Values =>
  fs.existsSync(file)
    ? ((yaml.parse(fs.readFileSync(file, 'utf8')) as Values | null) ?? {})
    : {};

const filled = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

export function readOwnOffice(home: string): OwnOffice {
  const file = path.join(home, 'config/backends.yaml');
  if (!fs.existsSync(file)) {
    throw new Refused(
      `There is no office in ${home} to test. To test a model with the configuration that comes with AI.Office, use --base --model <model>`
    );
  }
  const { backends } = BackendsConfigSchema.parse(read(file));
  const global = read(path.join(home, 'config/config.yaml'));
  const templates = new Map(
    [SHIPPED, path.join(home, 'positions')].flatMap(dir =>
      (fs.existsSync(dir) ? fs.readdirSync(dir) : [])
        .filter(name => name.endsWith('.yaml'))
        .map(name => {
          const template = read(path.join(dir, name));
          return [
            filled(template['id']) ?? path.parse(name).name,
            template,
          ] as const;
        })
    )
  );
  const ceo = templates.get('ceo')!;
  const assignments = [...templates].map(([position, template]) => ({
    position,
    backend:
      filled(template['default_backend']) ??
      filled(template['backend']) ??
      filled(global['default_backend']) ??
      String(ceo['backend']),
    model:
      filled(template['default_model']) ??
      filled(template['model']) ??
      String(ceo['model']),
  }));
  const { summary_backend, summary_model } = (global['context'] ??
    {}) as Values;
  const { max_per_position } = (global['lessons'] ?? {}) as Values;
  const given = (values: Values) =>
    Object.fromEntries(
      Object.entries(values).filter(([, value]) => value !== undefined)
    );
  return {
    home,
    backends,
    assignments,
    config: {
      ...given({ default_backend: global['default_backend'] }),
      context: given({ summary_backend, summary_model }),
      lessons: given({ max_per_position }),
    },
  };
}

/**
 * Whether a backend is a server on this machine or network. A name that is
 * not an address is taken for one when it has no dot, or an ending that is
 * for that.
 */
export function isLocalServer({
  type,
  url = DEFAULT_URLS[type as keyof typeof DEFAULT_URLS],
}: {
  type: string;
  url?: string | undefined;
}): boolean {
  if (url === undefined) return true;
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isIP(host) !== 0) return isPrivateAddress(host);
  return (
    !host.includes('.') ||
    /\.(local|localhost|lan|home|internal|home\.arpa)$/.test(host)
  );
}

/** What serves it, for a result: never an address or a name you gave it. */
export function serverName(
  id: string,
  backend: { type: string; url?: string | undefined }
): string {
  if (backend.type !== 'openai-compatible') {
    return findProvider(backend.type)?.name ?? backend.type;
  }
  return isLocalServer(backend)
    ? findProvider(id === 'lmstudio' ? id : backend.type)!.name
    : 'OpenAI-compatible provider';
}

/** What a swap changes: `backend/model`, or only the model. */
export function assign(own: OwnOffice, { position, model }: Swap): Assignment {
  const now = own.assignments.find(a => a.position === position);
  if (now === undefined) {
    throw new Refused(`Your office has no position "${position}"`);
  }
  const at = model.indexOf('/');
  const backend = model.slice(0, Math.max(at, 0));
  return Object.hasOwn(own.backends, backend)
    ? { position, backend, model: model.slice(at + 1) }
    : { position, backend: now.backend, model };
}

/** The same office with that assignment. */
export function withAssignment(own: OwnOffice, change: Assignment): OwnOffice {
  return {
    ...own,
    assignments: own.assignments.map(a =>
      a.position === change.position ? change : a
    ),
  };
}

/**
 * Every model the office can use: of its positions, and for the summaries of
 * long conversations, where the worker's own fills in what isn't set.
 */
export function modelsInUse(own: OwnOffice): Assignment[] {
  const { summary_backend, summary_model } = own.config['context'] as Values;
  const summaries = own.assignments
    .filter(({ position }) => position !== CEO)
    .map(({ position, backend, model }) => ({
      position,
      backend: filled(summary_backend) ?? backend,
      model: filled(summary_model) ?? model,
    }));
  return [...own.assignments, ...summaries];
}

/** Models of paid providers without a price: their cost can't be limited. */
export function unpriced(own: OwnOffice): string[] {
  const missing = modelsInUse(own)
    .filter(({ backend, model }) => {
      const its = own.backends[backend];
      return (
        its !== undefined &&
        !isLocalServer(its) &&
        its.pricing?.[model] === undefined
      );
    })
    .map(({ backend, model }) => `${model} (${backend})`);
  return [...new Set(missing)];
}

/** Every file of the office's own that says how to work, by its path in it. */
export function guidanceFiles(home: string): string[] {
  return GUIDANCE.flatMap(({ dir, pattern }) => {
    const folder = path.join(home, dir);
    return (fs.existsSync(folder) ? fs.readdirSync(folder) : [])
      .filter(name => pattern.test(name))
      .map(name => path.join(dir, name))
      .filter(file => fs.statSync(path.join(home, file)).isFile());
  });
}

const PRIVATE = { mode: 0o600 };

/** Copy the office into the home folder of a temporary one. */
export function copyOffice(
  own: OwnOffice,
  home: string,
  env: NodeJS.ProcessEnv
): void {
  for (const file of guidanceFiles(own.home)) {
    fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
    fs.copyFileSync(path.join(own.home, file), path.join(home, file));
  }
  const positions = path.join(home, 'positions');
  fs.mkdirSync(positions, { recursive: true });
  for (const { position, backend, model } of own.assignments) {
    const file = path.join(positions, `${position}.yaml`);
    const source = fs.existsSync(file)
      ? file
      : path.join(SHIPPED, `${position}.yaml`);
    // A file by another name than its position is left as it is
    if (!fs.existsSync(source)) continue;
    const doc = yaml.parseDocument(fs.readFileSync(source, 'utf8'));
    const prefix = position === CEO ? '' : 'default_';
    doc.set(`${prefix}backend`, backend);
    doc.set(`${prefix}model`, model);
    fs.writeFileSync(file, doc.toString());
  }
  fs.mkdirSync(path.join(home, 'config'), { recursive: true });
  fs.copyFileSync(
    path.join(own.home, 'config/backends.yaml'),
    path.join(home, 'config/backends.yaml')
  );
  fs.chmodSync(path.join(home, 'config/backends.yaml'), PRIVATE.mode);
  // Only the keys of backends: the tests search nothing
  const keys = read(path.join(own.home, 'config/secrets.yaml'))['backends'];
  if (keys !== undefined) {
    fs.writeFileSync(
      path.join(home, 'config/secrets.yaml'),
      yaml.stringify({ backends: keys }),
      PRIVATE
    );
  }
  for (const { api_key_env } of Object.values(own.backends)) {
    if (api_key_env !== undefined) env[api_key_env] = process.env[api_key_env];
  }
}

/** Take the keys out of an office that is kept to look into. */
export function removeKeys(home: string): void {
  fs.rmSync(path.join(home, 'config/secrets.yaml'), { force: true });
  const file = path.join(home, 'config/backends.yaml');
  if (!fs.existsSync(file)) return;
  const doc = yaml.parseDocument(fs.readFileSync(file, 'utf8'));
  const { backends } = (doc.toJS() ?? {}) as { backends?: Values };
  for (const id of Object.keys(backends ?? {})) {
    doc.deleteIn(['backends', id, 'api_key']);
  }
  fs.writeFileSync(file, doc.toString(), PRIVATE);
}
