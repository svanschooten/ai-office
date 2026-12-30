import { describe, it, expect, vi } from 'vitest';
import { InvalidOutputError, runModelCall } from '../../src/runtime/model-call';
import {
  BackendUnavailableError,
  classifyModelError,
  ModelCallError,
} from '../../src/runtime/model-errors';
import { BackendFaults } from '../../src/runtime/backend-faults';

const http = (statusCode: number, message = 'no', data?: unknown) =>
  Object.assign(new Error(message), { statusCode, data });

const bodied = (status: number, error: string) =>
  Object.assign(http(status, 'Bad Request'), {
    responseBody: JSON.stringify({ error }),
  });

describe('classifyModelError', () => {
  it.each([
    [http(429), 'rate_limited', 'rate_limit'],
    [http(500), 'transient', 'server'],
    [http(529), 'transient', 'server'],
    [http(408), 'transient', 'server'],
    [http(401), 'fatal', 'auth'],
    [http(403), 'fatal', 'auth'],
    [http(404), 'fatal', 'model_not_found'],
    [http(400), 'fatal', 'bad_request'],
    [http(400, 'prompt is too long: 9 tokens'), 'fatal', 'context_too_long'],
    [http(413), 'fatal', 'context_too_long'],
    // LM Studio and llama.cpp: the reason is only in the body
    [
      Object.assign(http(400, 'Bad Request'), {
        responseBody:
          '{"error":"Engine protocol predict request returned 400: {\\"error\\":{\\"code\\":400,\\"message\\":\\"request (9013 tokens) exceeds the available context size (8192 tokens), try increasing it\\",\\"type\\":\\"exceed_context_size_error\\"}}"}',
      }),
      'fatal',
      'context_too_long',
    ],
    // LM Studio, when a model goes away under a call, and when none is there
    [bodied(400, 'Model unloaded.'), 'transient', 'server'],
    [
      bodied(
        400,
        'The model has crashed without additional information. (Exit code: 6)'
      ),
      'transient',
      'server',
    ],
    [
      bodied(400, 'No models loaded. Please load a model first.'),
      'fatal',
      'model_not_found',
    ],
    // Only the overflow itself: a hint about the context size is not one
    [
      http(500, 'Failed to load model: try a smaller context size'),
      'transient',
      'server',
    ],
    [
      http(429, 'no', { error: { code: 'insufficient_quota' } }),
      'fatal',
      'quota',
    ],
    [
      new Error('x', { cause: { code: 'ECONNREFUSED' } }),
      'transient',
      'network',
    ],
    [new Error('fetch failed'), 'transient', 'network'],
    [
      Object.assign(new Error('bad'), {
        id: 'STRUCTURED_OUTPUT_SCHEMA_VALIDATION_FAILED',
      }),
      'invalid_output',
      'output',
    ],
    [new Error('Could not find API key'), 'fatal', 'auth'],
  ])('classifies %s', (error, kind, reason) => {
    expect(classifyModelError(error)).toMatchObject({ kind, reason });
  });

  it('leaves errors that are not the model alone', () => {
    expect(classifyModelError(new TypeError('x is undefined'))).toBeUndefined();
  });
});

describe('runModelCall', () => {
  const base = {
    backend: 'b',
    model: 'm',
    policy: { backoffBaseMs: 1, backoffMaxMs: 1 },
  };

  it('retries a transient error up to the limit', async () => {
    const attempt = vi.fn().mockRejectedValue(http(503));
    await expect(runModelCall({ ...base, attempt })).rejects.toThrow(
      ModelCallError
    );
    expect(attempt).toHaveBeenCalledTimes(4);
  });

  it('does not retry once the call had effects', async () => {
    const attempt = vi.fn().mockRejectedValue(http(503));
    await expect(
      runModelCall({ ...base, attempt, mayRetry: () => false })
    ).rejects.toThrow(ModelCallError);
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('does not sit out a very long Retry-After', async () => {
    const attempt = vi.fn().mockRejectedValue(
      Object.assign(http(429), {
        responseHeaders: { 'retry-after': '3600' },
      })
    );
    await expect(runModelCall({ ...base, attempt })).rejects.toThrow(
      ModelCallError
    );
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('reports an unusable backend', async () => {
    const onBackendFault = vi.fn();
    const attempt = vi.fn().mockRejectedValue(http(401));
    await expect(
      runModelCall({ ...base, attempt, onBackendFault })
    ).rejects.toThrow(BackendUnavailableError);
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(onBackendFault).toHaveBeenCalledOnce();
  });

  it('asks again with what was wrong, at most twice', async () => {
    const attempt = vi.fn(async (feedback?: string) => feedback ?? 'first');
    await expect(
      runModelCall({ ...base, attempt, validate: r => `bad: ${r}` })
    ).rejects.toThrow(InvalidOutputError);
    expect(attempt.mock.calls.map(c => c[0])).toEqual([
      undefined,
      'bad: first',
      'bad: bad: first',
    ]);
  });

  it('throws other errors as they are', async () => {
    const bug = new TypeError('oops');
    await expect(
      runModelCall({ ...base, attempt: () => Promise.reject(bug) })
    ).rejects.toBe(bug);
  });
});

describe('BackendFaults', () => {
  const failure = (reason: 'auth' | 'model_not_found') =>
    ({ kind: 'fatal', reason, message: 'x' }) as const;

  it('tells once per backend, or per missing model', () => {
    const told = vi.fn();
    const faults = new BackendFaults(told);
    faults.report('a', 'm1', failure('model_not_found'));
    faults.report('a', 'm1', failure('model_not_found'));
    expect(faults.blocks('a', 'm1')).toBe(true);
    expect(faults.blocks('a', 'm2')).toBe(false);
    faults.report('a', 'm2', failure('auth'));
    faults.report('a', 'm3', failure('auth'));
    expect(faults.blocks('a', 'm3')).toBe(true);
    expect(told).toHaveBeenCalledTimes(2);

    expect(faults.clear('a')).toBe(true);
    expect(faults.list()).toEqual([]);
    expect(faults.clear('a')).toBe(false);
  });
});
