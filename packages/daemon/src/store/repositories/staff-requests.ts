import type { Row } from '@libsql/client';
import type { ProjectId } from '@svanschooten/ai-office-core/types';
import type { Executor } from '../database';
import { now, optStr, str } from './rows';

export type StaffRequestStatus = 'proposed' | 'approved' | 'rejected';

/** Staff the CEO proposes to the user for a project that has a team. */
export interface StaffRequest {
  /** `staff-<uuid>` */
  id: string;
  projectId: ProjectId;
  positionId: string;
  count: number;
  reason: string;
  /** A worker id, or `ceo`. */
  requestedBy: string;
  /** The worker the new one replaces. */
  replaces?: string | undefined;
  /** The replacement of the lead project manager. */
  lead: boolean;
  /** The workstream the new staff join. */
  workstream?: string | undefined;
  status: StaffRequestStatus;
  createdAt: string;
  updatedAt: string;
}

export class StaffRequestRepository {
  constructor(private readonly db: Executor) {}

  async add(
    request: Omit<StaffRequest, 'status' | 'createdAt' | 'updatedAt'>
  ): Promise<void> {
    const ts = now();
    await this.db.execute({
      sql: `INSERT INTO staff_requests (id, project_id, position_id, count,
              reason, requested_by, replaces, lead, workstream, status,
              created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?)`,
      args: [
        request.id,
        request.projectId,
        request.positionId,
        request.count,
        request.reason,
        request.requestedBy,
        request.replaces ?? null,
        request.lead ? 1 : 0,
        request.workstream ?? null,
        ts,
        ts,
      ],
    });
  }

  async get(id: string): Promise<StaffRequest | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM staff_requests WHERE id = ?',
      args: [id],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : toRequest(row);
  }

  /** Oldest first. */
  async list(
    filter: { projectId?: ProjectId; status?: StaffRequestStatus } = {}
  ): Promise<StaffRequest[]> {
    const where: string[] = [];
    const args: string[] = [];
    if (filter.projectId !== undefined) {
      where.push('project_id = ?');
      args.push(filter.projectId);
    }
    if (filter.status !== undefined) {
      where.push('status = ?');
      args.push(filter.status);
    }
    const result = await this.db.execute({
      sql: `SELECT * FROM staff_requests ${
        where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
      } ORDER BY created_at, id`,
      args,
    });
    return result.rows.map(toRequest);
  }

  /**
   * Move a request from one status to another. False when it was no longer in
   * `from`, so two answers can't both apply.
   */
  async setStatus(
    id: string,
    from: StaffRequestStatus,
    to: StaffRequestStatus
  ): Promise<boolean> {
    const result = await this.db.execute({
      sql: `UPDATE staff_requests SET status = ?, updated_at = ?
            WHERE id = ? AND status = ?`,
      args: [to, now(), id, from],
    });
    return result.rowsAffected > 0;
  }
}

function toRequest(row: Row): StaffRequest {
  return {
    id: str(row, 'id'),
    projectId: str(row, 'project_id'),
    positionId: str(row, 'position_id'),
    count: Number(row['count']),
    reason: str(row, 'reason'),
    requestedBy: str(row, 'requested_by'),
    replaces: optStr(row, 'replaces'),
    lead: Number(row['lead']) === 1,
    workstream: optStr(row, 'workstream'),
    status: str(row, 'status') as StaffRequestStatus,
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}
