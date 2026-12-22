/**
 * A real model for a whole office, from the environment: the smoke test reads
 * `AI_OFFICE_SMOKE_*`, the evals `AI_OFFICE_EVAL_*`.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { RealModel } from './harness';

/** The shipped positions, by id. */
const POSITIONS = fs
  .readdirSync(path.resolve(__dirname, '../../packages/core/positions'))
  .map(file => path.parse(file).name);

/** A comma-separated list, or undefined when it is unset or empty. */
export function list(value: string | undefined): string[] | undefined {
  const items = (value ?? '')
    .split(',')
    .map(item => item.trim())
    .filter(item => item !== '');
  return items.length === 0 ? undefined : items;
}

/**
 * Lessons to give an office, one `position=text` per line; a line that is
 * neither fails rather than goes unused.
 */
export function lessons(name: string): { position: string; text: string }[] {
  return (process.env[name] ?? '')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line !== '')
    .map(line => {
      const at = line.indexOf('=');
      const position = line.slice(0, Math.max(at, 0)).trim();
      const text = line.slice(at + 1).trim();
      if (!POSITIONS.includes(position) || text === '') {
        throw new Error(`${name}: "${line}" is not position=lesson`);
      }
      return { position, text };
    });
}

/** A positive number from the environment, or `fallback` when unset. */
export function positive(name: string, fallback: number): number {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  if (!(n > 0)) throw new Error(`${name}: "${value}" is not a positive number`);
  return n;
}

/** `ceo=a,project-manager=b` as a map; a typo fails rather than goes unused. */
function perPosition(name: string): Record<string, string> {
  const models: Record<string, string> = {};
  for (const pair of list(process.env[name]) ?? []) {
    const [position, model] = pair.split('=').map(part => part.trim());
    if (!position || !model) {
      throw new Error(`${name}: "${pair}" is not position=model`);
    }
    if (!POSITIONS.includes(position)) {
      throw new Error(
        `${name}: no position "${position}" (${POSITIONS.join(', ')})`
      );
    }
    models[position] = model;
  }
  return models;
}

/**
 * The model from `<prefix>_MODEL`, `_MODELS`, `_TYPE`, `_URL` and
 * `_API_KEY_ENV`; by default the shipped model in LM Studio on this machine.
 */
export function realModel(prefix: string): RealModel {
  const env = process.env;
  const type = env[`${prefix}_TYPE`] ?? 'openai-compatible';
  // The shipped model
  const model = env[`${prefix}_MODEL`] ?? 'qwen3.5-4b';
  // LM Studio on this machine, as in the shipped backends.yaml
  const url =
    env[`${prefix}_URL`] ??
    (type === 'openai-compatible' ? 'http://localhost:1234/v1' : undefined);
  const key = env[`${prefix}_API_KEY_ENV`];
  return {
    model,
    models: perPosition(`${prefix}_MODELS`),
    backend: {
      type,
      ...(url === undefined ? {} : { url }),
      ...(key === undefined ? {} : { api_key_env: key }),
      // As the shipped lmstudio backend
      limits: { max_tokens_per_call: 4096 },
    },
  };
}

/**
 * The office settings for a small project with a real model: a short context
 * keeps each call quick, also for a small model on a CPU, and a confused turn
 * ends instead of looping.
 */
export const SMALL_PROJECT_CONFIG = {
  turns: { mail_batch: 3, mail_tokens: 1500 },
  budgets: { turn: { max_steps: 8, max_tokens: 40_000 } },
  context: { max_entry_chars: 2000, max_summary_chars: 1000 },
  // A call to a small model takes up to about 2 minutes; one that hangs is
  // tried again well before the step's time is up
  model_calls: { timeout_seconds: 240 },
};
