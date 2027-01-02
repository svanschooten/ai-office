/**
 * The user's own office in the benchmark: what tells its workers how to work,
 * and the models they use. It is copied into the temporary office, so the
 * office itself is only read. The tests keep their own settings (limits, the
 * sandbox), or results would say nothing.
 */
import { placeOf } from '@svanschooten/ai-office-core/config/model-place';
import {
  chooseModel,
  positionChoice,
  staysLocal,
  type ModelRef,
} from '@svanschooten/ai-office-core/config/model-choice';
import { MODEL_BEFORE_0_9 } from '@svanschooten/ai-office-core/config/upgrade';
import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import {
  findProvider,
  isLocalServer,
} from '@svanschooten/ai-office-core/config/providers';
import { packageRoot } from '@svanschooten/ai-office-core/config/defaults';
import { BackendsConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import { CEO, positionFiles } from './positions';
import { type Swap, Refused } from './swap';

const SHIPPED = packageRoot();

/** What is copied as it is; besides it the positions, the backends and their keys. */
const GUIDANCE = [
  { dir: 'playbooks', pattern: /\.md$/ },
  { dir: 'templates/messages', pattern: /\.md$/ },
];

export type Backend = ReturnType<
  typeof BackendsConfigSchema.parse
>['backends'][string];
type Values = Record<string, unknown>;

const PRIVATE = { mode: 0o600 };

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

/** The backends of an office; undefined when there is none in this folder. */
export function readBackends(
  home: string
): Record<string, Backend> | undefined {
  const file = path.join(home, 'config/backends.yaml');
  return fs.existsSync(file)
    ? BackendsConfigSchema.parse(read(file)).backends
    : undefined;
}

/** The key that is kept for a backend, apart from its other settings. */
export function keptKey(home: string, backend: string): string | undefined {
  const keys = read(path.join(home, 'config/secrets.yaml'))['backends'];
  return filled((keys as Values | undefined)?.[backend]);
}

/** Give a temporary office that key, for a backend there. */
export function keepKey(home: string, backend: string, key: string): void {
  fs.writeFileSync(
    path.join(home, 'config/secrets.yaml'),
    yaml.stringify({ backends: { [backend]: key } }),
    PRIVATE
  );
}

const filled = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

export function readOwnOffice(home: string): OwnOffice {
  const backends = readBackends(home);
  if (backends === undefined) {
    throw new Refused(
      `There is no office in ${home} to test. To test a model with the configuration that comes with AI.Office, use --base --model <model>`
    );
  }
  const global = read(path.join(home, 'config/config.yaml'));
  const templates = new Map(
    [...positionFiles(SHIPPED), ...positionFiles(home)].map(
      ([position, file]) => [position, read(file)] as const
    )
  );
  const ceo = templates.get('ceo')!;
  // An office from before 0.9.0 keeps the shipped ones where they were; one
  // that was never started since has no `kept_models` yet (ADR-040)
  const kept = (global['kept_models'] ?? {
    ceo: MODEL_BEFORE_0_9,
    positions: MODEL_BEFORE_0_9,
  }) as Partial<Record<'ceo' | 'positions', ModelRef>>;
  const leader = {
    backend: filled(ceo['backend']) ?? kept.ceo?.backend ?? '',
    model: filled(ceo['model']) ?? kept.ceo?.model ?? '',
  };
  const yours = positionFiles(home);
  const assignments = [...templates].map(([position, template]) => ({
    position,
    ...(position === 'ceo'
      ? leader
      : chooseModel(
          leader,
          [
            yours.has(position) ||
            filled(template['default_backend']) !== undefined
              ? positionChoice(template)
              : kept.positions,
          ],
          { asBefore: kept.positions !== undefined }
        )),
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
      ...given({ kept_models: global['kept_models'] }),
      context: given({ summary_backend, summary_model }),
      lessons: given({ max_per_position }),
    },
  };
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
 * long conversations, where the CEO's fills in what isn't set, or in an
 * office from before 0.9.0 the worker's own.
 */
export function modelsInUse(own: OwnOffice): Assignment[] {
  const { summary_backend, summary_model } = own.config['context'] as Values;
  // Without `kept_models`, or with positions kept there, it is from before
  const kept = own.config['kept_models'] as Values | undefined;
  const ceo =
    kept === undefined || kept['positions'] !== undefined
      ? undefined
      : own.assignments.find(a => a.position === CEO);
  const summaries = own.assignments
    .filter(({ position }) => position !== CEO)
    .map(({ position, backend, model }) => {
      // A local worker's summaries stay local when the CEO isn't
      const worker = { backend, model };
      const leader =
        ceo === undefined
          ? worker
          : staysLocal(ceo, [worker], m => {
              const its = own.backends[m.backend];
              return its !== undefined && placeOf(its, m.model) === 'local';
            });
      return {
        position,
        backend: filled(summary_backend) ?? leader.backend,
        model: filled(summary_model) ?? leader.model,
      };
    });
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

/** The files that are copied as they are, by their path in the office. */
function guidanceFiles(home: string): string[] {
  return GUIDANCE.flatMap(({ dir, pattern }) => {
    const folder = path.join(home, dir);
    return (fs.existsSync(folder) ? fs.readdirSync(folder) : [])
      .filter(name => pattern.test(name))
      .map(name => path.join(dir, name))
      .filter(file => fs.statSync(path.join(home, file)).isFile());
  });
}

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
  const files = {
    own: positionFiles(own.home),
    shipped: positionFiles(SHIPPED),
  };
  for (const { position, backend, model } of own.assignments) {
    const source = files.own.get(position) ?? files.shipped.get(position)!;
    const doc = yaml.parseDocument(fs.readFileSync(source, 'utf8'));
    const prefix = position === CEO ? '' : 'default_';
    doc.set(`${prefix}backend`, backend);
    doc.set(`${prefix}model`, model);
    // One file each, by its own name: the office takes any name, and the last
    fs.writeFileSync(path.join(positions, `${position}.yaml`), doc.toString());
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
