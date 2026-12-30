import type { Row } from '@libsql/client';
import type {
  ConnectionGrant,
  Outgoing,
  ToolDefinition,
} from '@svanschooten/ai-office-core/connections';
import type { Database } from '../database';
import { json, now, optStr, str, toJson } from './rows';

export interface ConnectionRecord {
  id: string;
  url: string;
  local: boolean;
  keyEnv?: string | undefined;
  problem?: string | undefined;
  checkedAt: string;
  createdAt: string;
}

/** A tool of a connection: as the server has it, and as the user agreed. */
export interface ToolRecord {
  name: string;
  /** Unset once the server has it no more. */
  offered?: ToolDefinition | undefined;
  agreed?: ToolDefinition | undefined;
  enabled: boolean;
  /** Unset: as its claim says. */
  ask?: boolean | undefined;
}

export class ConnectionRepository {
  constructor(private readonly db: Database) {}

  async list(): Promise<ConnectionRecord[]> {
    const result = await this.db.execute(
      'SELECT * FROM connections ORDER BY id'
    );
    return result.rows.map(toConnection);
  }

  async get(id: string): Promise<ConnectionRecord | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM connections WHERE id = ?',
      args: [id],
    });
    return result.rows[0] === undefined
      ? undefined
      : toConnection(result.rows[0]);
  }

  async add(connection: ConnectionRecord): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO connections
              (id, url, local, key_env, problem, checked_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        connection.id,
        connection.url,
        connection.local ? 1 : 0,
        connection.keyEnv ?? null,
        connection.problem ?? null,
        connection.checkedAt,
        connection.createdAt,
      ],
    });
  }

  /** The variable its key is read from; undefined for one of our own. */
  async setKeyEnv(id: string, keyEnv: string | undefined): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE connections SET key_env = ? WHERE id = ?',
      args: [keyEnv ?? null, id],
    });
  }

  async setProblem(id: string, problem: string | undefined): Promise<void> {
    await this.db.execute({
      sql: 'UPDATE connections SET problem = ? WHERE id = ?',
      args: [problem ?? null, id],
    });
  }

  async remove(id: string): Promise<void> {
    await this.db.transaction(async tx => {
      for (const table of ['connection_tools', 'project_connections']) {
        await tx.execute({
          sql: `DELETE FROM ${table} WHERE connection = ?`,
          args: [id],
        });
      }
      await tx.execute({
        sql: 'DELETE FROM connections WHERE id = ?',
        args: [id],
      });
    });
  }

  async tools(id: string): Promise<ToolRecord[]> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM connection_tools WHERE connection = ? ORDER BY name',
      args: [id],
    });
    return result.rows.map(row => ({
      name: str(row, 'name'),
      offered: json<ToolDefinition>(row, 'offered'),
      agreed: json<ToolDefinition>(row, 'agreed'),
      enabled: Number(row['enabled']) === 1,
      ask: row['ask'] === null ? undefined : Number(row['ask']) === 1,
    }));
  }

  /**
   * What the server has now; what the user agreed to stays as it is. False,
   * and nothing is kept, when the user removed the connection meanwhile.
   */
  async offer(
    { id, createdAt }: Pick<ConnectionRecord, 'id' | 'createdAt'>,
    tools: readonly ToolDefinition[],
    checkedAt: string
  ): Promise<boolean> {
    return this.db.transaction(async tx => {
      // Only these: the key may have changed while the server was asked
      const { rowsAffected } = await tx.execute({
        sql: `UPDATE connections SET checked_at = ?, problem = NULL
              WHERE id = ? AND created_at = ?`,
        args: [checkedAt, id, createdAt],
      });
      if (rowsAffected === 0) return false;
      await tx.execute({
        sql: 'UPDATE connection_tools SET offered = NULL WHERE connection = ?',
        args: [id],
      });
      for (const tool of tools) {
        await tx.execute({
          sql: `INSERT INTO connection_tools (connection, name, offered)
                VALUES (?, ?, ?)
                ON CONFLICT(connection, name) DO UPDATE SET
                  offered = excluded.offered`,
          args: [id, tool.name, JSON.stringify(tool)],
        });
      }
      await tx.execute({
        sql: `DELETE FROM connection_tools
              WHERE connection = ? AND offered IS NULL AND agreed IS NULL`,
        args: [id],
      });
      return true;
    });
  }

  async choose(
    id: string,
    choices: readonly {
      name: string;
      enabled: boolean;
      agreed?: ToolDefinition | undefined;
      ask?: boolean | undefined;
    }[]
  ): Promise<void> {
    await this.db.transaction(async tx => {
      for (const { name, enabled, agreed, ask } of choices) {
        await tx.execute({
          sql: `UPDATE connection_tools
                SET enabled = ?, agreed = COALESCE(?, agreed), ask = ?
                WHERE connection = ? AND name = ?`,
          args: [
            enabled ? 1 : 0,
            toJson(agreed),
            ask === undefined ? null : ask ? 1 : 0,
            id,
            name,
          ],
        });
      }
    });
  }

  /** A tool that is no longer what was agreed to asks again. */
  async forgetAllowed(id: string, names: readonly string[]): Promise<void> {
    for (const name of names) {
      await this.db.execute({
        sql: `UPDATE connection_tools SET ask = NULL
              WHERE connection = ? AND name = ? AND ask = 0`,
        args: [id, name],
      });
    }
  }

  async projectsWith(id: string): Promise<string[]> {
    const result = await this.db.execute({
      sql: `SELECT project_id FROM project_connections
            WHERE connection = ? ORDER BY project_id`,
      args: [id],
    });
    return result.rows.map(row => str(row, 'project_id'));
  }

  async grants(projectId: string): Promise<ConnectionGrant[]> {
    const result = await this.db.execute({
      sql: `SELECT * FROM project_connections
            WHERE project_id = ? ORDER BY connection`,
      args: [projectId],
    });
    return result.rows.map(row => ({
      connection: str(row, 'connection'),
      positions: json<string[]>(row, 'positions'),
    }));
  }

  /** Whether a project may use the web; undefined when it never had one. */
  async web(projectId: string): Promise<boolean | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT web FROM project_web WHERE project_id = ?',
      args: [projectId],
    });
    const web = result.rows[0]?.['web'];
    return web === undefined ? undefined : Number(web) === 1;
  }

  async give(
    projectId: string,
    grants: readonly ConnectionGrant[],
    web: boolean
  ): Promise<void> {
    await this.db.transaction(async tx => {
      await tx.execute({
        sql: 'DELETE FROM project_connections WHERE project_id = ?',
        args: [projectId],
      });
      for (const { connection, positions } of grants) {
        await tx.execute({
          sql: `INSERT INTO project_connections
                  (project_id, connection, positions) VALUES (?, ?, ?)`,
          args: [projectId, connection, toJson(positions)],
        });
      }
      await tx.execute({
        sql: `INSERT INTO project_web (project_id, web) VALUES (?, ?)
              ON CONFLICT(project_id) DO UPDATE SET web = excluded.web`,
        args: [projectId, web ? 1 : 0],
      });
    });
  }

  async noteOutgoing(
    projectId: string,
    { workerId, kind, target, sent }: Omit<Outgoing, 'number' | 'at'>
  ): Promise<void> {
    await this.db.execute({
      sql: `INSERT INTO outgoing (project_id, worker_id, at, kind, target, sent)
            VALUES (?, ?, ?, ?, ?, ?)`,
      args: [projectId, workerId, now(), kind, target, toJson(sent)],
    });
  }

  /** What went out of a project, the newest first. */
  async outgoing(projectId: string): Promise<Outgoing[]> {
    const result = await this.db.execute({
      sql: 'SELECT * FROM outgoing WHERE project_id = ? ORDER BY number DESC',
      args: [projectId],
    });
    return result.rows.map(row => ({
      number: Number(row['number']),
      at: str(row, 'at'),
      workerId: str(row, 'worker_id'),
      kind: str(row, 'kind') as Outgoing['kind'],
      target: str(row, 'target'),
      sent: json<Record<string, unknown>>(row, 'sent'),
    }));
  }
}

function toConnection(row: Row): ConnectionRecord {
  return {
    id: str(row, 'id'),
    url: str(row, 'url'),
    local: Number(row['local']) === 1,
    keyEnv: optStr(row, 'key_env'),
    problem: optStr(row, 'problem'),
    checkedAt: str(row, 'checked_at'),
    createdAt: str(row, 'created_at'),
  };
}
