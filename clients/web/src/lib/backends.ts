/** How the settings pages describe backends. */
import type { Backend, OfficeStatus } from '@ai-office/contract';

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

/** A backend the scheduler stopped using, if it is. */
export function faultOf(status: OfficeStatus | undefined, id: string) {
  return status?.scheduler.faults.find(
    f => f.backend === id && f.resumedAt === undefined
  );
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
