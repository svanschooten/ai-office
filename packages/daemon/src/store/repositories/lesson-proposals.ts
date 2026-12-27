import type { Row } from '@libsql/client';
import { newId } from '@svanschooten/ai-office-core/ids';
import type { ProjectId } from '@svanschooten/ai-office-core/types';
import type { Database, Executor } from '../database';
import { json, now, optStr, str, toJson } from './rows';

/** What a review, or a failed check, found wrong with a task. */
export interface TaskReview {
  seq: number;
  projectId: ProjectId;
  taskId: string;
  /** The position of the task's owner then. */
  position: string;
  /** Set when a check found it, not the manager. */
  checkId?: string | undefined;
  /** The manager's words, or what the check printed. */
  note: string;
}

export type LessonProposalStatus = 'proposed' | 'approved' | 'rejected';

/** An existing lesson, with the text it had when the draft was made. */
export interface LessonRef {
  id: string;
  text: string;
}

/** A lesson the office drafted, which counts once the user approves it. */
export interface LessonProposal {
  id: string;
  /** The project it was learned in. */
  projectId: ProjectId;
  position: string;
  text: string;
  taskId: string;
  /** What the review said that it was drafted from. */
  review: string;
  /** The lesson it is a changed text of. */
  replaces?: LessonRef | undefined;
  /** A lesson that says much the same. */
  similar?: LessonRef | undefined;
  status: LessonProposalStatus;
  createdAt: string;
  updatedAt: string;
}

export type NewLessonProposal = Omit<
  LessonProposal,
  'id' | 'status' | 'createdAt' | 'updatedAt'
>;

/** What reviews found wrong, and the lessons drafted from it (ADR-025). */
export class LessonProposalRepository {
  constructor(private readonly db: Pick<Database, 'execute' | 'transaction'>) {}

  async addReview(review: Omit<TaskReview, 'seq'>): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO task_reviews
              (project_id, task_id, position, check_id, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [
        review.projectId,
        review.taskId,
        review.position,
        review.checkId ?? null,
        review.note,
        now(),
      ],
    });
  }

  /** The reviews no lessons were drafted from yet, oldest first. */
  async openReviews(projectId: ProjectId): Promise<TaskReview[]> {
    const result = await this.db.execute({
      sql: `SELECT * FROM task_reviews
            WHERE project_id = ? AND drafted = 0 ORDER BY seq`,
      args: [projectId],
    });
    return result.rows.map(row => ({
      seq: Number(row['seq']),
      projectId: str(row, 'project_id'),
      taskId: str(row, 'task_id'),
      position: str(row, 'position'),
      checkId: optStr(row, 'check_id'),
      note: str(row, 'note'),
    }));
  }

  /**
   * Save what was drafted from a project's reviews up to `lastSeq`, which are
   * done with then: both or neither, so a retry drafts nothing twice.
   */
  save(
    projectId: ProjectId,
    lastSeq: number,
    proposals: readonly NewLessonProposal[]
  ): Promise<LessonProposal[]> {
    return this.db.transaction(async tx => {
      const saved: LessonProposal[] = [];
      for (const proposal of proposals) {
        saved.push(await insert(tx, proposal));
      }
      await tx.execute({
        sql: 'UPDATE task_reviews SET drafted = 1 WHERE project_id = ? AND seq <= ?',
        args: [projectId, lastSeq],
      });
      return saved;
    });
  }

  async get(id: string): Promise<LessonProposal | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM lesson_proposals WHERE id = ?',
      args: [id],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : toProposal(row);
  }

  /**
   * Move a proposal from one status to another. False when it was no longer
   * in `from`, so two answers can't both apply.
   */
  async setStatus(
    id: string,
    from: LessonProposalStatus,
    to: LessonProposalStatus
  ): Promise<boolean> {
    const result = await this.db.execute({
      sql: `UPDATE lesson_proposals SET status = ?, updated_at = ?
            WHERE id = ? AND status = ?`,
      args: [to, now(), id, from],
    });
    return result.rowsAffected > 0;
  }

  /** Oldest first. */
  async list(
    filter: {
      projectId?: ProjectId | undefined;
      status?: LessonProposalStatus | undefined;
    } = {}
  ): Promise<LessonProposal[]> {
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
      sql: `SELECT * FROM lesson_proposals ${
        where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
      } ORDER BY created_at, id`,
      args,
    });
    return result.rows.map(toProposal);
  }
}

async function insert(
  db: Executor,
  proposal: NewLessonProposal
): Promise<LessonProposal> {
  const ts = now();
  const saved: LessonProposal = {
    ...proposal,
    id: newId(),
    status: 'proposed',
    createdAt: ts,
    updatedAt: ts,
  };
  await db.execute({
    sql: `INSERT INTO lesson_proposals (id, project_id, position, text, task_id,
            review, replaces, similar, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      saved.id,
      saved.projectId,
      saved.position,
      saved.text,
      saved.taskId,
      saved.review,
      toJson(saved.replaces),
      toJson(saved.similar),
      saved.status,
      ts,
      ts,
    ],
  });
  return saved;
}

function toProposal(row: Row): LessonProposal {
  return {
    id: str(row, 'id'),
    projectId: str(row, 'project_id'),
    position: str(row, 'position'),
    text: str(row, 'text'),
    taskId: str(row, 'task_id'),
    review: str(row, 'review'),
    replaces: json<LessonRef>(row, 'replaces'),
    similar: json<LessonRef>(row, 'similar'),
    status: str(row, 'status') as LessonProposalStatus,
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}
