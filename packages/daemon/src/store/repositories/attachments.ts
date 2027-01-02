import type { AttachmentType } from '@svanschooten/ai-office-core/attachments';
import type { Executor } from '../database';
import { optStr, str } from './rows';

export interface StoredAttachment {
  id: string;
  /** Who sent it to the office: only they can send it on. */
  tokenId: string;
  /** Unset while it waits in the office's folder to be sent. */
  projectId?: string | undefined;
  /** The project's folder it was put in. */
  folder?: string | undefined;
  /** In that folder, once it is there. */
  name: string;
  type: AttachmentType;
  bytes: number;
  width?: number | undefined;
  height?: number | undefined;
  /** The smaller copy for models, beside it. */
  copyName?: string | undefined;
  createdAt: string;
}

export class AttachmentRepository {
  constructor(private readonly db: Executor) {}

  /** Add it, or change what is kept of it. */
  async put(a: StoredAttachment): Promise<void> {
    await this.db.execute({
      sql: `INSERT OR REPLACE INTO attachments (id, token_id, project_id, folder,
              name, type, bytes, width, height, copy_name, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        a.id,
        a.tokenId,
        a.projectId ?? null,
        a.folder ?? null,
        a.name,
        a.type,
        a.bytes,
        a.width ?? null,
        a.height ?? null,
        a.copyName ?? null,
        a.createdAt,
      ],
    });
  }

  async get(id: string): Promise<StoredAttachment | undefined> {
    return (await this.select('id = ?', [id]))[0];
  }

  /** The oldest first, as they were sent. */
  ofProject(projectId: string): Promise<StoredAttachment[]> {
    return this.select('project_id = ?', [projectId]);
  }

  /** The project's folder is another one now, with the files in it. */
  async setFolder(projectId: string, folder: string): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE attachments SET folder = ? WHERE project_id = ?',
      args: [folder, projectId],
    });
  }

  unsent(): Promise<StoredAttachment[]> {
    return this.select('project_id IS NULL', []);
  }

  async delete(id: string): Promise<void> {
    await this.db.execute({
      sql: 'DELETE FROM attachments WHERE id = ?',
      args: [id],
    });
  }

  private async select(
    where: string,
    args: string[]
  ): Promise<StoredAttachment[]> {
    const { rows } = await this.db.execute({
      sql: `SELECT * FROM attachments WHERE ${where} ORDER BY created_at, rowid`,
      args,
    });
    const optNum = (value: unknown) =>
      value === null || value === undefined ? undefined : Number(value);
    return rows.map(row => ({
      id: str(row, 'id'),
      tokenId: str(row, 'token_id'),
      projectId: optStr(row, 'project_id'),
      folder: optStr(row, 'folder'),
      name: str(row, 'name'),
      type: str(row, 'type') as AttachmentType,
      bytes: Number(row['bytes']),
      width: optNum(row['width']),
      height: optNum(row['height']),
      copyName: optStr(row, 'copy_name'),
      createdAt: str(row, 'created_at'),
    }));
  }
}
