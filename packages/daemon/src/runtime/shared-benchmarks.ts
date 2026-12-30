/**
 * The benchmark results that others shared, from the website: fetched when
 * someone looks at the benchmarks, at most once a day, and kept in the
 * office's folder. The request says nothing about the office. Without a
 * connection the last copy stays.
 */
import * as fs from 'node:fs';
import {
  listBenchmarks,
  parseShared,
  readSharedCopy,
  SHARED_BENCHMARKS_URL,
  sharedBenchmarksFile,
  type SharedCopy,
} from '@svanschooten/ai-office-core/benchmarks';
import { writeFileAtomic } from '@svanschooten/ai-office-core/config/yaml-edit';
import {
  type BenchmarkShare,
  shareOf,
} from '@svanschooten/ai-office-core/benchmark-sharing';
import {
  ConflictError,
  errorMessage,
  NotFoundError,
} from '@svanschooten/ai-office-core/errors';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { isAtWork } from './benchmark-runs';

const DAY_MS = 24 * 60 * 60 * 1000;
/** After a failure, as the page asks every minute. */
const RETRY_MS = 60 * 60 * 1000;
/** The page waits for it. */
const TIMEOUT_MS = 5000;
const MAX_BYTES = 20 * 1024 * 1024;

export interface SharedBenchmarksDeps {
  home: string;
  /** The setting `benchmarks.shared`. */
  enabled: () => boolean;
  fetch?: typeof fetch;
  now?: () => number;
  /** The results that come with the office. */
  published?: string;
}

export class SharedBenchmarks {
  private busy: Promise<void> | undefined;
  private failed: { at: number; error: string } | undefined;

  constructor(private readonly deps: SharedBenchmarksDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** All results the office has, the shared ones brought up to date first. */
  async list() {
    await this.refresh();
    const { home, published } = this.deps;
    const { shared, ...found } = listBenchmarks(home, published);
    return {
      ...found,
      shared: {
        enabled: this.deps.enabled(),
        newer: shared?.newer ?? 0,
        ...(shared && { checkedAt: shared.checkedAt }),
        ...(this.failed && { error: this.failed.error }),
      },
    };
  }

  /** What sharing a result of this office makes public; sends nothing. */
  async share(id: string): Promise<BenchmarkShare> {
    const { home, published } = this.deps;
    const { entries } = listBenchmarks(home, published);
    const own = entries.find(
      ({ source, result }) => source === 'own' && result.id === id
    );
    if (own === undefined) {
      throw new NotFoundError('Benchmark result of this office', id);
    }
    if (await isAtWork(home, id)) {
      throw new ConflictError(
        `${id} is still running: share it when it is done`
      );
    }
    return shareOf(
      own.result,
      new Set(
        entries
          .filter(({ source }) => source === 'published')
          .map(({ result }) => result.id)
      )
    );
  }

  private async refresh(): Promise<void> {
    if (!this.deps.enabled()) {
      // Off means that they are not shown either
      this.failed = undefined;
      fs.rmSync(sharedBenchmarksFile(this.deps.home), { force: true });
      return;
    }
    if (this.failed && this.now() - this.failed.at < RETRY_MS) return;
    const copy = readSharedCopy(this.deps.home);
    const age = copy && this.now() - Date.parse(copy.checkedAt);
    // One from the future is of a clock that was wrong
    if (age !== undefined && age >= 0 && age < DAY_MS) return;
    this.busy ??= this.fetch(copy).finally(() => (this.busy = undefined));
    await this.busy;
  }

  private async fetch(copy: SharedCopy | undefined): Promise<void> {
    try {
      const response = await (this.deps.fetch ?? fetch)(SHARED_BENCHMARKS_URL, {
        headers: copy?.etag === undefined ? {} : { 'If-None-Match': copy.etag },
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const checkedAt = new Date(this.now()).toISOString();
      if (response.status === 304 && copy !== undefined) {
        await response.body?.cancel();
        this.save({ ...copy, checkedAt });
        return;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`the website answered ${response.status}`);
      }
      const shared: unknown = JSON.parse(await textOf(response));
      parseShared(shared);
      const etag = response.headers.get('etag');
      this.save({ checkedAt, ...(etag === null ? {} : { etag }), shared });
    } catch (error) {
      this.failed = { at: this.now(), error: reasonOf(error) };
      Logger.debug('The shared benchmark results were not fetched', { error });
    }
  }

  private save(copy: SharedCopy): void {
    this.failed = undefined;
    // Switched off in the meantime
    if (!this.deps.enabled()) return;
    writeFileAtomic(
      sharedBenchmarksFile(this.deps.home),
      `${JSON.stringify(copy)}\n`,
      0o600
    );
  }
}

/**
 * The body, given up on when it is far larger than these results can be. It has
 * a time limit of its own: Node can lose that of the request by now.
 */
async function textOf(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (reader === undefined) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  let late = false;
  const giveUp = () => void reader.cancel().catch(() => undefined);
  const timer = setTimeout(() => {
    late = true;
    giveUp();
  }, TIMEOUT_MS);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (late) throw new DOMException('too late', 'TimeoutError');
      if (done) return Buffer.concat(chunks).toString('utf8');
      size += value.length;
      if (size > MAX_BYTES) throw new Error('the file is too large');
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
    giveUp();
  }
}

function reasonOf(error: unknown): string {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return `no answer within ${TIMEOUT_MS / 1000} seconds`;
  }
  if (error instanceof SyntaxError || (error as Error).name === 'ZodError') {
    return 'the file is not one this office can read';
  }
  // `fetch failed` says nothing; its cause does
  const { cause } = error as Error;
  return errorMessage(cause instanceof Error ? cause : error);
}
