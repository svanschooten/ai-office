import type { Row } from '@libsql/client';
import type { Project, ProjectId } from '@svanschooten/ai-office-core/types';
import type { Executor } from '../database';
import { json, now, optStr, str, toJson } from './rows';

/** Projects, with every field of `Project` and the CEO's analysis. */
export class ProjectRepository {
  constructor(private readonly db: Executor) {}

  async save(project: Project, analysis?: unknown): Promise<void> {
    // Callers that predate createdAt may leave the timestamps out
    const createdAt = project.createdAt ?? project.updatedAt ?? now();
    const updatedAt = project.updatedAt ?? createdAt;
    await this.db.execute({
      sql: `INSERT INTO projects (id, name, description, status, root_directory,
              team_id, details, questions, ambiguities, dismissed, answers, analysis, paused_from, budget,
              pause_reason, draft_lessons, named_by_user, accepted_at, max_checkpoints, kind, without_memory, without_sign_off, text_rule, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name,
              description = excluded.description,
              status = excluded.status,
              root_directory = excluded.root_directory,
              team_id = excluded.team_id,
              details = excluded.details,
              questions = excluded.questions,
              ambiguities = excluded.ambiguities,
              dismissed = excluded.dismissed,
              answers = excluded.answers,
              analysis = COALESCE(excluded.analysis, projects.analysis),
              paused_from = excluded.paused_from,
              budget = excluded.budget,
              pause_reason = excluded.pause_reason,
              draft_lessons = excluded.draft_lessons,
              named_by_user = excluded.named_by_user,
              accepted_at = excluded.accepted_at,
              max_checkpoints = excluded.max_checkpoints,
              kind = excluded.kind,
              without_memory = excluded.without_memory,
              without_sign_off = excluded.without_sign_off,
              text_rule = excluded.text_rule,
              updated_at = excluded.updated_at`,
      args: [
        project.id,
        project.name ?? null,
        project.description ?? '',
        project.status,
        project.rootDirectory ?? '',
        project.teamId ?? null,
        project.details ?? null,
        toJson(project.questions),
        toJson(project.ambiguities),
        toJson(project.dismissed),
        toJson(project.answers),
        toJson(analysis),
        project.pausedFrom ?? null,
        toJson(project.budget),
        project.pauseReason ?? null,
        project.draftLessons === undefined
          ? null
          : project.draftLessons
            ? 1
            : 0,
        project.namedByUser === true ? 1 : 0,
        project.acceptedAt ?? null,
        project.maxCheckpoints ?? null,
        project.kind ?? null,
        project.withoutMemory === true ? 1 : 0,
        project.withoutSignOff === true ? 1 : 0,
        project.textRule ?? null,
        createdAt,
        updatedAt,
      ],
    });
  }

  async get(id: ProjectId): Promise<Project | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM projects WHERE id = ?',
      args: [id],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : toProject(row);
  }

  async list(): Promise<Project[]> {
    const result = await this.db.execute(
      'SELECT * FROM projects ORDER BY created_at, id'
    );
    return result.rows.map(toProject);
  }

  async getAnalysis<T>(id: ProjectId): Promise<T | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT analysis FROM projects WHERE id = ?',
      args: [id],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : json<T>(row, 'analysis');
  }

  /** All stored analyses, by project id. */
  async listAnalyses<T>(): Promise<Map<ProjectId, T>> {
    const result = await this.db.execute(
      'SELECT id, analysis FROM projects WHERE analysis IS NOT NULL'
    );
    return new Map(
      result.rows.map(row => [str(row, 'id'), json<T>(row, 'analysis') as T])
    );
  }

  async setAnalysis(id: ProjectId, analysis: unknown): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE projects SET analysis = ? WHERE id = ?',
      args: [toJson(analysis), id],
    });
  }

  async setRootDirectory(id: ProjectId, rootDirectory: string): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE projects SET root_directory = ? WHERE id = ?',
      args: [rootDirectory, id],
    });
  }

  async delete(id: ProjectId): Promise<void> {
    await this.db.execute({
      sql: 'DELETE FROM projects WHERE id = ?',
      args: [id],
    });
  }
}

function toProject(row: Row): Project {
  return {
    id: str(row, 'id'),
    kind: optStr(row, 'kind') as Project['kind'],
    name: optStr(row, 'name'),
    namedByUser: Number(row['named_by_user']) === 1 ? true : undefined,
    description: str(row, 'description'),
    status: str(row, 'status') as Project['status'],
    rootDirectory: str(row, 'root_directory'),
    teamId: optStr(row, 'team_id'),
    details: optStr(row, 'details'),
    questions: json<string[]>(row, 'questions'),
    ambiguities: json<string[]>(row, 'ambiguities'),
    dismissed: json<string[]>(row, 'dismissed'),
    answers: json<Record<string, string>>(row, 'answers'),
    pausedFrom: optStr(row, 'paused_from') as Project['pausedFrom'],
    budget: json<Project['budget']>(row, 'budget'),
    pauseReason: optStr(row, 'pause_reason') as Project['pauseReason'],
    draftLessons:
      row['draft_lessons'] === null
        ? undefined
        : Number(row['draft_lessons']) === 1,
    acceptedAt: optStr(row, 'accepted_at'),
    maxCheckpoints:
      row['max_checkpoints'] === null
        ? undefined
        : Number(row['max_checkpoints']),
    withoutMemory: Number(row['without_memory']) === 1 ? true : undefined,
    withoutSignOff: Number(row['without_sign_off']) === 1 ? true : undefined,
    textRule: optStr(row, 'text_rule') as Project['textRule'],
    createdAt: str(row, 'created_at'),
    updatedAt: str(row, 'updated_at'),
  };
}
