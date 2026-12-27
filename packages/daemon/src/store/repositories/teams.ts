import type { Row } from '@libsql/client';
import type { ProjectId, TeamId } from '@svanschooten/ai-office-core/types';
import type { Database, Executor } from '../database';
import type { TeamState } from '@svanschooten/ai-office-core/lifecycle/team';
import type { ProposalState } from '@svanschooten/ai-office-core/team-proposal';
import { json, now, str, toJson } from './rows';

/** A team proposal and its state, as the CEO tracks it. */
export interface TeamRecord<A = unknown> {
  projectId: ProjectId;
  analysis: A;
  status: TeamState;
  /** The slots to hire and the budget, as the user adjusted them. */
  proposal?: ProposalState | undefined;
  /** What each additional project manager owns; unset with only a lead. */
  workstreams?: Workstream[] | undefined;
}

/** A named part of a project, with its manager and workers. */
export interface Workstream {
  name: string;
  managerId: string;
  workerIds: string[];
}

interface Slot {
  position_id: string;
  count?: number | undefined;
  reason?: string | undefined;
}

/** Teams and their position slots (from the analysis' team composition). */
export class TeamRepository {
  constructor(private readonly db: Database) {}

  async save<A>(id: TeamId, team: TeamRecord<A>): Promise<void> {
    await this.db.transaction(tx => this.saveIn(tx, id, team));
  }

  /** Save inside a transaction the caller already has open. */
  async saveIn<A>(
    tx: Executor,
    id: TeamId,
    team: TeamRecord<A>
  ): Promise<void> {
    const slots =
      (team.analysis as { team_composition?: Slot[] } | undefined)
        ?.team_composition ?? [];
    const ts = now();
    {
      await tx.execute({
        sql: `INSERT INTO teams (id, project_id, status, analysis, workstreams,
                proposal, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO UPDATE SET
                project_id = excluded.project_id,
                status = excluded.status,
                analysis = excluded.analysis,
                workstreams = excluded.workstreams,
                proposal = excluded.proposal,
                updated_at = excluded.updated_at`,
        args: [
          id,
          team.projectId,
          team.status,
          JSON.stringify(team.analysis),
          toJson(team.workstreams),
          toJson(team.proposal),
          ts,
          ts,
        ],
      });
      await tx.execute({
        sql: 'DELETE FROM team_slots WHERE team_id = ?',
        args: [id],
      });
      for (const slot of slots) {
        await tx.execute({
          sql: `INSERT INTO team_slots (team_id, position_id, count, reason)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(team_id, position_id) DO UPDATE SET
                  count = team_slots.count + excluded.count`,
          args: [id, slot.position_id, slot.count ?? 1, slot.reason ?? null],
        });
      }
    }
  }

  async list<A>(): Promise<Map<TeamId, TeamRecord<A>>> {
    const result = await this.db.execute(
      'SELECT * FROM teams ORDER BY created_at, id'
    );
    return new Map(result.rows.map(row => [str(row, 'id'), toTeam<A>(row)]));
  }

  async slots(
    id: TeamId
  ): Promise<{ positionId: string; count: number; reason?: string }[]> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM team_slots WHERE team_id = ? ORDER BY position_id',
      args: [id],
    });
    return result.rows.map(row => ({
      positionId: str(row, 'position_id'),
      count: Number(row['count']),
      ...(row['reason'] === null ? {} : { reason: str(row, 'reason') }),
    }));
  }

  async delete(id: TeamId): Promise<void> {
    await this.db.execute({
      sql: 'DELETE FROM teams WHERE id = ?',
      args: [id],
    });
  }
}

function toTeam<A>(row: Row): TeamRecord<A> {
  return {
    projectId: str(row, 'project_id'),
    status: str(row, 'status') as TeamState,
    analysis: json<A>(row, 'analysis') as A,
    workstreams: json<Workstream[]>(row, 'workstreams'),
    proposal: json<ProposalState>(row, 'proposal'),
  };
}
