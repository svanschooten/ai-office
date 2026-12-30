import type { Row } from '@libsql/client';
import type { ProjectCommit } from '@svanschooten/ai-office-core/own-git';
import type { ProjectId } from '@svanschooten/ai-office-core/types';
import type { Executor } from '../database';
import { now, optStr, str } from './rows';

/** A commit with what only the office needs of it. */
export interface CommitRecord extends ProjectCommit {
  /** The commit its branch began at; unset in a repository without any. */
  beganAt?: string | undefined;
}

/** The commits the office made in the user's own git (ADR-035). */
export class CommitRepository {
  constructor(private readonly db: Executor) {}

  async add(
    commit: Omit<CommitRecord, 'id' | 'createdAt' | 'pushedTo' | 'pushedAt'>
  ): Promise<CommitRecord> {
    const result = await this.db.execute({
      sql: `INSERT INTO project_commits (project_id, number, commit_id, branch,
              began_at, title, files, created_at)
            SELECT ?, COALESCE(MAX(number), 0) + 1, ?, ?, ?, ?, ?, ?
            FROM project_commits WHERE project_id = ?
            RETURNING *`,
      args: [
        commit.projectId,
        commit.commit,
        commit.branch,
        commit.beganAt ?? null,
        commit.title,
        commit.files,
        now(),
        commit.projectId,
      ],
    });
    return toCommit(result.rows[0]!);
  }

  /** A project's, oldest first. */
  async list(projectId: ProjectId): Promise<CommitRecord[]> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM project_commits WHERE project_id = ? ORDER BY number',
      args: [projectId],
    });
    return result.rows.map(toCommit);
  }

  async pushed(commit: ProjectCommit, to: string): Promise<CommitRecord> {
    const result = await this.db.execute({
      sql: `UPDATE project_commits SET pushed_to = ?, pushed_at = ?
            WHERE project_id = ? AND number = ? RETURNING *`,
      args: [to, now(), commit.projectId, Number(commit.id.slice(1))],
    });
    return toCommit(result.rows[0]!);
  }
}

const toCommit = (row: Row): CommitRecord => ({
  id: `C${Number(row['number'])}`,
  projectId: str(row, 'project_id'),
  commit: str(row, 'commit_id'),
  branch: str(row, 'branch'),
  beganAt: optStr(row, 'began_at'),
  title: str(row, 'title'),
  files: Number(row['files']),
  createdAt: str(row, 'created_at'),
  pushedTo: optStr(row, 'pushed_to'),
  pushedAt: optStr(row, 'pushed_at'),
});
