/** The form of a backend: what it starts with, and what it sends. Pure. */
import type { Backend, PatchBackendsByIdBody, PostBackendsBody } from '@svanschooten/ai-office-contract';
import { modelList, type ProviderType } from './backends';

export const LIMITS = [
  ['max_concurrent', 'Calls at once'],
  ['rpm', 'Requests per minute'],
  ['tpm', 'Tokens per minute'],
  ['max_tokens_per_call', 'Tokens per answer'],
] as const;
type LimitKey = (typeof LIMITS)[number][0];

/** Which models can see images: `default` leaves it to the office. */
export type Vision = 'default' | 'all' | 'some' | 'none';

/** Which models are marked private. */
export type Marked = 'none' | 'all' | 'some';

export interface BackendFields {
  id: string;
  type: ProviderType;
  url: string;
  key: string;
  clearKey: boolean;
  keyEnv: string;
  /** The numbers as typed: Vue gives numbers, an emptied field ''. */
  timeout: string | number;
  priority: string | number;
  limits: Record<LimitKey, string | number>;
  vision: Vision;
  visionModels: string;
  marked: Marked;
  privateModels: string;
}

function visionOf(models: readonly string[] | undefined): Vision {
  if (models === undefined) return 'default';
  if (models.includes('*')) return 'all';
  return models.length === 0 ? 'none' : 'some';
}

/** What the form shows for a backend, or for a new one. A stored key is never shown. */
export function fieldsOf(backend: Partial<Backend> = {}): BackendFields {
  const { id = '', type = 'openai-compatible', url = '', api_key_env = '', timeout = '', priority = '', limits, vision_models, private_models: marked = [] } = backend;
  const vision = visionOf(vision_models);
  return {
    id,
    type: type as ProviderType,
    url,
    key: '',
    clearKey: false,
    keyEnv: api_key_env,
    timeout,
    priority,
    limits: Object.fromEntries(LIMITS.map(([key]) => [key, limits?.[key] ?? ''])) as BackendFields['limits'],
    vision,
    visionModels: vision === 'some' ? (vision_models ?? []).join(', ') : '',
    marked: marked.length === 0 ? 'none' : marked.includes('*') ? 'all' : 'some',
    privateModels: marked.includes('*') ? '' : marked.join(', '),
  };
}

const numberOf = (typed: string | number) => (String(typed).trim() === '' ? undefined : Number(typed));

/** The limits as typed; undefined when none is set. */
function limitsOf({ limits }: BackendFields) {
  const set = LIMITS.flatMap(([key]) => {
    const n = numberOf(limits[key]);
    return n === undefined ? [] : [[key, n] as const];
  });
  return set.length === 0 ? undefined : Object.fromEntries(set);
}

/** The models that can see images, as chosen; undefined for the default. */
function visionModelsOf({ vision, visionModels }: BackendFields): string[] | undefined {
  switch (vision) {
    case 'all':
      return ['*'];
    case 'none':
      return [];
    case 'some':
      return modelList(visionModels);
    default:
      return undefined;
  }
}

function privateModelsOf({ marked, privateModels }: BackendFields): string[] | undefined {
  if (marked === 'all') return ['*'];
  const models = marked === 'some' ? modelList(privateModels) : [];
  return models.length === 0 ? undefined : models;
}

/** What is set by the form, apart from its key; undefined for what isn't. */
const valuesOf = (fields: BackendFields) => ({
  url: fields.url.trim() || undefined,
  api_key_env: fields.keyEnv.trim() || undefined,
  timeout: numberOf(fields.timeout),
  priority: numberOf(fields.priority),
  limits: limitsOf(fields),
  vision_models: visionModelsOf(fields),
  private_models: privateModelsOf(fields),
});

export const newBackend = (fields: BackendFields): PostBackendsBody => ({
  id: fields.id.trim(),
  type: fields.type,
  api_key: fields.key.trim() || undefined,
  ...valuesOf(fields),
});

/** Only what changed: null for what was emptied. */
export function changesTo(before: Backend, fields: BackendFields): PatchBackendsByIdBody {
  const now = valuesOf(fields);
  const changed = (Object.keys(now) as Array<keyof typeof now>).filter(
    key => JSON.stringify(now[key] ?? null) !== JSON.stringify(before[key] ?? null)
  );
  return {
    api_key: fields.clearKey ? null : fields.key.trim() || undefined,
    ...Object.fromEntries(changed.map(key => [key, now[key] ?? null])),
  };
}
