import type { Executor } from '../database';
import { now, str } from './rows';

/**
 * Every fact the office keeps here, by its name up to the first `:`, and
 * whether it comes along when a backup is restored (ADR-037). A new one has to
 * be added: say no to a yes of the user, and to what goes on by itself.
 */
const COMES_ALONG: Readonly<Record<string, boolean>> = {
  // Which backups and containers are its own
  'office-id': true,
  // Who does a small job
  job: true,
  // What checks ran when the office first saw them, or the user accepted
  'check-scripts': true,
  // What the manager declared; it counts once the project was resumed
  completion: true,
  // What the user was told already
  'changed-check': true,
  'invalid-checks': true,
  'failed-at-the-end': true,
  egress_internet_only_told: true,
  stall: true,
  // The backup was made while the office ran, which isn't a crash
  running: false,
  // Would go on by itself with the files or the workers of a project
  restoring: false,
  'to-project': false,
  // Which model servers were away then, and what waited for them
  backend_waits: false,
  // A yes, which may have been withdrawn since
  own_network_allowed: false,
};

const nameOf = (key: string) => key.split(':', 1)[0]!;

export const comesAlong = (key: string): boolean =>
  Object.hasOwn(COMES_ALONG, nameOf(key)) && COMES_ALONG[nameOf(key)]!;

/** Facts about the office that outlive the process. */
export class OfficeStateRepository {
  constructor(private readonly db: Executor) {}

  async get(key: string): Promise<string | undefined> {
    const result = await this.db.execute({
      sql: 'SELECT value FROM office_state WHERE key = ?',
      args: [key],
    });
    const row = result.rows[0];
    return row === undefined ? undefined : str(row, 'value');
  }

  async set(key: string, value: string): Promise<void> {
    if (!Object.hasOwn(COMES_ALONG, nameOf(key))) {
      throw new Error(
        `Say in COMES_ALONG whether ${nameOf(key)} comes along in a backup`
      );
    }
    await this.db.execute({
      sql: `INSERT INTO office_state (key, value, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET
              value = excluded.value, updated_at = excluded.updated_at`,
      args: [key, value, now()],
    });
  }
}
