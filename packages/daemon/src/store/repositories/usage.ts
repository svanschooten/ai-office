import type { Executor } from '../database';
import { now, optStr, str } from './rows';

/** The tokens of one request to a model; the input includes cached ones. */
export interface RequestTokens {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  cacheWriteTokens?: number | undefined;
}

/** One model call. */
export interface UsageRecord {
  backend: string;
  model: string;
  workerId?: string | undefined;
  projectId?: string | undefined;
  turnId?: string | undefined;
  /** Requests the call made: the steps of an agent loop. */
  steps: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  /** Input tokens written to the cache; only for the cost, not stored. */
  cacheWriteTokens?: number | undefined;
  /** What each of its requests used; only for the cost, not stored. */
  requests?: readonly RequestTokens[] | undefined;
  durationMs: number;
  /** Estimated cost in US dollars; unset without pricing. */
  cost?: number | undefined;
  ok: boolean;
}

export interface UsageTotals {
  /** Model calls: one agent loop each, which may make several requests. */
  calls: number;
  /** Requests sent to the model: the steps of those calls. */
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  cost: number;
}

/** Totals of one backend, model and project. */
export interface UsageGroup extends UsageTotals {
  backend: string;
  model: string;
  projectId?: string | undefined;
}

export interface UsageFilter {
  projectId?: string | undefined;
  workerId?: string | undefined;
  /** Calls at or after this time (ISO). */
  since?: string | undefined;
}

const TOTALS = `COUNT(*) AS calls,
  COALESCE(SUM(steps), 0) AS requests,
  COALESCE(SUM(input_tokens), 0) AS input_tokens,
  COALESCE(SUM(output_tokens), 0) AS output_tokens,
  COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
  COALESCE(SUM(cost), 0) AS cost`;

export class UsageRepository {
  constructor(private readonly db: Executor) {}

  async insert(record: UsageRecord, ts: string = now()): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO usage (ts, backend, model, worker_id, project_id,
              turn_id, steps, input_tokens, output_tokens, cached_tokens,
              duration_ms, cost, ok)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        ts,
        record.backend,
        record.model,
        record.workerId ?? null,
        record.projectId ?? null,
        record.turnId ?? null,
        record.steps,
        record.inputTokens,
        record.outputTokens,
        record.cachedTokens,
        Math.round(record.durationMs),
        record.cost ?? null,
        record.ok ? 1 : 0,
      ],
    });
  }

  async totals(filter: UsageFilter = {}): Promise<UsageTotals> {
    const { where, args } = clause(filter);
    const result = await this.db.execute({
      sql: `SELECT ${TOTALS} FROM usage ${where}`,
      args,
    });
    return toTotals(result.rows[0]!);
  }

  /** The workers that used something in a project. */
  async workersOf(projectId: string): Promise<string[]> {
    const result = await this.db.execute({
      sql: `SELECT DISTINCT worker_id FROM usage
            WHERE project_id = ? AND worker_id IS NOT NULL`,
      args: [projectId],
    });
    return result.rows.map(row => str(row, 'worker_id'));
  }

  /** How long at least one agent of a project had a turn. */
  async workedMs(projectId: string): Promise<number> {
    const { rows } = await this.db.execute({
      sql: 'SELECT ts, duration_ms FROM usage WHERE project_id = ?',
      args: [projectId],
    });
    // A row is written when its turn ends
    const turns = rows
      .map(row => {
        const end = Date.parse(str(row, 'ts'));
        return { start: end - Number(row['duration_ms'] ?? 0), end };
      })
      .sort((a, b) => a.start - b.start);
    let worked = 0;
    let until = -Infinity;
    for (const { start, end } of turns) {
      worked += Math.max(0, end - Math.max(start, until));
      until = Math.max(until, end);
    }
    return worked;
  }

  /** Model usage for a result, retaining how many calls had no price. */
  async projectModels(
    projectId: string
  ): Promise<
    (UsageTotals & { backend: string; model: string; unpricedCalls: number })[]
  > {
    const result = await this.db.execute({
      sql: `SELECT backend, model, ${TOTALS}, COUNT(*) - COUNT(cost) AS unpriced_calls
            FROM usage WHERE project_id = ?
            GROUP BY backend, model ORDER BY backend, model`,
      args: [projectId],
    });
    return result.rows.map(row => ({
      ...toTotals(row),
      backend: str(row, 'backend'),
      model: str(row, 'model'),
      unpricedCalls: Number(row['unpriced_calls']),
    }));
  }

  /** Totals per backend, model and project. */
  async groups(filter: UsageFilter = {}): Promise<UsageGroup[]> {
    const { where, args } = clause(filter);
    const result = await this.db.execute({
      sql: `SELECT backend, model, project_id, ${TOTALS} FROM usage ${where}
            GROUP BY backend, model, project_id
            ORDER BY backend, model, project_id`,
      args,
    });
    return result.rows.map(row => ({
      backend: str(row, 'backend'),
      model: str(row, 'model'),
      projectId: optStr(row, 'project_id'),
      ...toTotals(row),
    }));
  }
}

function clause(filter: UsageFilter): { where: string; args: string[] } {
  const parts: string[] = [];
  const args: string[] = [];
  const add = (sql: string, value: string | undefined) => {
    if (value === undefined) return;
    parts.push(sql);
    args.push(value);
  };
  add('project_id = ?', filter.projectId);
  add('worker_id = ?', filter.workerId);
  add('ts >= ?', filter.since);
  return {
    where: parts.length === 0 ? '' : `WHERE ${parts.join(' AND ')}`,
    args,
  };
}

function toTotals(row: Record<string, unknown>): UsageTotals {
  return {
    calls: Number(row['calls']),
    requests: Number(row['requests']),
    inputTokens: Number(row['input_tokens']),
    outputTokens: Number(row['output_tokens']),
    cachedTokens: Number(row['cached_tokens']),
    cost: Number(row['cost']),
  };
}
