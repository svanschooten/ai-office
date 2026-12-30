/** How the settings pages describe backends. */
import type { Backend, BackendCredit, OfficeStatus, PostProvidersByIdConnectBody } from '@svanschooten/ai-office-contract';

export const BACKEND_TYPES = [
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'openai-compatible', label: 'OpenAI-compatible (LM Studio, vLLM, …)' },
  { value: 'ollama', label: 'Ollama' },
] as const;

export type ProviderType = (typeof BACKEND_TYPES)[number]['value'];

/** Where the key comes from, in words. */
export function keyLabel(backend: Backend): { text: string; tone: string } {
  switch (backend.api_key_source) {
    case 'secret':
      return { text: 'Key stored', tone: 'ok' };
    case 'env':
      return { text: `Key from ${backend.api_key_env ?? 'env'}`, tone: 'ok' };
    case 'literal':
      return { text: 'Key in backends.yaml', tone: 'warn' };
    default:
      return backend.api_key_env !== undefined
        ? { text: `${backend.api_key_env} not set`, tone: 'danger' }
        : backend.type === 'anthropic' || backend.type === 'openai'
          ? { text: 'No key', tone: 'danger' }
          : { text: 'No key needed', tone: 'muted' };
  }
}

/** Whether an address is on another server than the one before it. */
function otherServer(url: string, before: string | undefined): boolean {
  if (before === undefined || !URL.canParse(url) || !URL.canParse(before)) return false;
  return new URL(url).origin !== new URL(before).origin;
}

/**
 * Whether the backend's stored key must be given again at this address: the
 * daemon doesn't send it to another server than the one it was given for.
 */
export function needsKeyAgain(backend: Backend | undefined, url: string): boolean {
  return (
    backend !== undefined &&
    (backend.api_key_source === 'secret' || backend.literal_api_key_stored) &&
    otherServer(url.trim(), backend.url)
  );
}

/** Where the key comes from when a provider is connected; `keep`: the one it has. */
export type KeySource = 'paste' | 'env' | 'keep' | 'none';

/** What tells the daemon about the key. */
export function keySent(from: KeySource, { key, env }: { key: string; env: string }): PostProvidersByIdConnectBody {
  switch (from) {
    case 'paste':
      return { api_key: key.trim() };
    case 'env':
      return { api_key_env: env.trim() };
    case 'none':
      return { api_key: null };
    case 'keep':
      return {};
  }
}

/** A backend the scheduler stopped using, if it is. */
export function faultOf(status: OfficeStatus | undefined, id: string) {
  return status?.scheduler.faults.find(
    f => f.backend === id && f.resumedAt === undefined
  );
}

/** Since when a backend can't be reached, if it is waited for; nothing of a daemon before 0.8.0. */
export function waitOf(status: OfficeStatus | undefined, id: string) {
  return waitsOf(status).find(w => w.backend === id);
}
export const waitsOf = (status: OfficeStatus | undefined) =>
  (status?.scheduler.unreachable as OfficeStatus['scheduler']['unreachable'] | undefined) ?? [];

/** Model ids as typed, with commas or on lines of their own. */
export function modelList(text: string): string[] {
  return [...new Set(text.split(/[,\n]/).map(id => id.trim()).filter(Boolean))];
}

/** "2 at once, 60 rpm". */
export function limitsText(backend: Backend): string {
  const l = backend.limits ?? {};
  return [
    l.max_concurrent !== undefined ? `${l.max_concurrent} at once` : '',
    l.rpm !== undefined ? `${l.rpm} rpm` : '',
    l.tpm !== undefined ? `${l.tpm} tpm` : '',
    l.max_tokens_per_call !== undefined ? `${l.max_tokens_per_call} tokens/call` : '',
  ]
    .filter(Boolean)
    .join(', ');
}

/** "$12.30, 4 DIEM for today". */
export function creditText(amounts: NonNullable<BackendCredit['amounts']>): string {
  return amounts
    .map(({ amount, unit, note }) => {
      const sum =
        unit === 'USD'
          ? `${amount < 0 ? '-' : ''}$${Math.abs(amount).toFixed(2)}`
          : `${Number(amount.toFixed(2))} ${unit}`;
      return note === undefined ? sum : `${sum} ${note}`;
    })
    .join(', ');
}
