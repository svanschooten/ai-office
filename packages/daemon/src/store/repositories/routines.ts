import type { Row } from '@libsql/client';
import type { ConnectionGrant } from '@svanschooten/ai-office-core/connections';
import type {
  Routine,
  RoutineKind,
  RoutineRun,
  RoutineStatus,
  RunBudget,
  RunOutcome,
  Schedule,
} from '@svanschooten/ai-office-core/routines';
import type { Executor } from '../database';
import { json, optStr, str, toJson } from './rows';

/** A routine with what only the office needs of it. */
export interface RoutineRecord extends Routine {
  /** The positions, playbooks and checks the user has seen in its folder. */
  officeFiles: string;
}

const numberOf = (id: string) => Number(id.slice(1));

export class RoutineRepository {
  constructor(private readonly db: Executor) {}

  /** Returns it with its id. */
  async add(routine: Omit<RoutineRecord, 'id'>): Promise<RoutineRecord> {
    const result = await this.db.execute({
      sql: `INSERT INTO routines (name, kind, description, root_directory,
              schedule, budget, position, backend, model, connections, web, text_rule,
              status, failures,
              next_at, office_files, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING number`,
      args: [
        routine.name,
        routine.kind,
        ...plan(routine),
        ...state(routine),
        routine.createdAt,
      ],
    });
    return { ...routine, id: `R${Number(result.rows[0]!['number'])}` };
  }

  async save(routine: RoutineRecord): Promise<void> {
    await this.db.execute({
      sql: `UPDATE routines SET name = ?, description = ?, root_directory = ?,
              schedule = ?, budget = ?, position = ?, backend = ?, model = ?,
              connections = ?, web = ?, text_rule = ?,
              status = ?, failures = ?, next_at = ?, office_files = ?
            WHERE number = ?`,
      args: [
        routine.name,
        ...plan(routine),
        ...state(routine),
        numberOf(routine.id),
      ],
    });
  }

  async list(): Promise<RoutineRecord[]> {
    const result = await this.db.execute(
      'SELECT * FROM routines ORDER BY number'
    );
    return result.rows.map(toRoutine);
  }

  async remove(id: string): Promise<void> {
    // Not left to the foreign key, which a connection can have off
    await this.db.execute({
      sql: 'DELETE FROM routine_runs WHERE routine = ?',
      args: [numberOf(id)],
    });
    await this.db.execute({
      sql: 'DELETE FROM routines WHERE number = ?',
      args: [numberOf(id)],
    });
  }

  /** Insert a run, or replace what became of it. */
  async saveRun(run: RoutineRun): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO routine_runs (routine, number, due_at, started_at,
              ended_at, outcome, project_id, note, tokens, cost)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(routine, number) DO UPDATE SET
              ended_at = excluded.ended_at,
              outcome = excluded.outcome,
              project_id = excluded.project_id,
              note = excluded.note,
              tokens = excluded.tokens,
              cost = excluded.cost`,
      args: [
        numberOf(run.routineId),
        run.number,
        run.dueAt ?? null,
        run.startedAt,
        run.endedAt ?? null,
        run.outcome,
        run.projectId ?? null,
        run.note ?? null,
        run.tokens,
        run.cost,
      ],
    });
  }

  /** Whether an existing routine records this project as one of its runs. */
  async hasRun(projectId: string): Promise<boolean> {
    const result = await this.db.execute({
      sql: 'SELECT 1 FROM routine_runs WHERE project_id = ? LIMIT 1',
      args: [projectId],
    });
    return result.rows.length > 0;
  }

  /** The runs of a routine, the newest first. */
  async runs(id: string, limit = -1): Promise<RoutineRun[]> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM routine_runs WHERE routine = ? ORDER BY number DESC LIMIT ?',
      args: [numberOf(id), limit],
    });
    return result.rows.map(toRun);
  }

  /** Those of all routines that aren't over. */
  async running(): Promise<RoutineRun[]> {
    const result = await this.db.execute(
      "SELECT * FROM routine_runs WHERE outcome = 'running' ORDER BY routine, number"
    );
    return result.rows.map(toRun);
  }
}

const plan = (r: Omit<RoutineRecord, 'id'>) => [
  r.description,
  r.rootDirectory,
  JSON.stringify(r.schedule),
  r.budget === undefined ? null : JSON.stringify(r.budget),
  r.position ?? null,
  r.backend ?? null,
  r.model ?? null,
  toJson(r.connections),
  r.web === false ? 0 : null,
  r.textRule ?? null,
];
const state = (r: Omit<RoutineRecord, 'id'>) => [
  r.status,
  r.failures,
  r.nextAt ?? null,
  r.officeFiles,
];

function toRoutine(row: Row): RoutineRecord {
  return {
    id: `R${Number(row['number'])}`,
    name: str(row, 'name'),
    kind: str(row, 'kind') as RoutineKind,
    description: str(row, 'description'),
    rootDirectory: str(row, 'root_directory'),
    schedule: json<Schedule>(row, 'schedule')!,
    budget: json<RunBudget>(row, 'budget') ?? undefined,
    position: optStr(row, 'position'),
    backend: optStr(row, 'backend'),
    model: optStr(row, 'model'),
    connections: json<ConnectionGrant[]>(row, 'connections'),
    web: row['web'] === 0 ? false : undefined,
    textRule: optStr(row, 'text_rule') as RoutineRecord['textRule'],
    status: str(row, 'status') as RoutineStatus,
    failures: Number(row['failures']),
    nextAt: optStr(row, 'next_at'),
    officeFiles: str(row, 'office_files'),
    createdAt: str(row, 'created_at'),
  };
}

const toRun = (row: Row): RoutineRun => ({
  routineId: `R${Number(row['routine'])}`,
  number: Number(row['number']),
  dueAt: optStr(row, 'due_at'),
  startedAt: str(row, 'started_at'),
  endedAt: optStr(row, 'ended_at'),
  outcome: str(row, 'outcome') as RunOutcome,
  projectId: optStr(row, 'project_id'),
  note: optStr(row, 'note'),
  tokens: Number(row['tokens']),
  cost: Number(row['cost']),
});
