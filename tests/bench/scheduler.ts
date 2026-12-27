/**
 * How much one scheduler round costs as the office grows: the database
 * queries it makes and how long it takes, with every agent idle, and while
 * another turn keeps writing.
 *
 *   npm run bench:scheduler
 *
 * Agents are fakes that read their paused state from the database, as a
 * worker does; their turns never run, since nothing is sent to them. Each
 * agent has a history of finished messages, as in an office that has run a
 * while.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { InStatement } from '@libsql/client';
import type { Address } from '@svanschooten/ai-office-core/message';
import { Logger } from '@svanschooten/ai-office-core/logger';
import { OfficeDatabase } from '@svanschooten/ai-office-daemon/store/office-database';
import type { Database } from '@svanschooten/ai-office-daemon/store/database';
import {
  type ScheduledAgent,
  Scheduler,
} from '@svanschooten/ai-office-daemon/runtime/scheduler';
import { TurnRunner } from '@svanschooten/ai-office-daemon/runtime/turn-runner';

const SIZES = [10, 50, 200];
const ROUNDS = 20;
/** Finished messages per agent, as history. */
const HISTORY = 50;
/** Every this many agents, one waits for a reply. */
const WAITING_EVERY = 10;

class IdleAgent implements ScheduledAgent {
  readonly address: Address;
  readonly label: string;
  readonly backendId = 'fake';

  constructor(
    readonly id: string,
    private readonly db: Database
  ) {
    this.address = `worker:${id}`;
    this.label = id;
  }

  eventScope() {
    return { actor: this.address, projectId: 'p1' };
  }
  isRunning() {
    return true;
  }
  async isPaused() {
    // As WorkerInstance does: one query for its status
    await this.db.reads.execute({
      sql: 'SELECT 1 FROM messages WHERE to_addr = ? LIMIT 1',
      args: [this.address],
    });
    return false;
  }
  async setCapacityWait() {}
  async runTurn() {}
}

/** Counts the statements that reach the database. */
function counting(db: Database): { count: () => number; reset: () => void } {
  let n = 0;
  const execute = db.execute.bind(db);
  const read = db.reads.execute.bind(db.reads);
  const transaction = db.transaction.bind(db);
  db.reads.execute = statement => {
    n++;
    return read(statement);
  };
  db.execute = (statement: InStatement) => {
    n++;
    return execute(statement);
  };
  db.transaction = fn =>
    transaction(tx =>
      fn({
        execute: statement => {
          n++;
          return tx.execute(statement);
        },
      })
    );
  return { count: () => n, reset: () => (n = 0) };
}

async function seed(office: OfficeDatabase, agents: number): Promise<void> {
  const now = new Date().toISOString();
  await office.db.transaction(async tx => {
    for (let a = 0; a < agents; a++) {
      for (let m = 0; m < HISTORY; m++) {
        await tx.execute({
          sql: `INSERT INTO messages (id, thread_id, from_addr, to_addr, intent, lane, subject, markdown,
                  priority, status, attempts, available_at, created_at, updated_at)
                VALUES (?, 't', 'ceo', ?, 'inform', 'mail', 's', 'm', 50, 'completed', 1, ?, ?, ?)`,
          args: [`h-${a}-${m}`, `worker:a${a}`, now, now, now],
        });
      }
      if (a % WAITING_EVERY === 0) {
        const later = new Date(Date.now() + 3_600_000).toISOString();
        await tx.execute({
          sql: `INSERT INTO waits (request_id, agent, peer, deadline, created_at)
                VALUES (?, ?, 'worker:x', ?, ?)`,
          args: [`w-${a}`, `worker:a${a}`, later, now],
        });
      }
    }
  });
}

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

async function measure(agents: number, writing: boolean) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-bench-'));
  const office = new OfficeDatabase(path.join(dir, 'office.db'));
  await office.initializeSchema();
  await seed(office, agents);

  const runner = new TurnRunner({ database: office.db });
  const scheduler = new Scheduler();
  for (let a = 0; a < agents; a++) {
    await scheduler.add(new IdleAgent(`a${a}`, office.db), runner);
  }
  const round = () =>
    (scheduler as unknown as { dispatch(): Promise<void> }).dispatch();
  await round();

  // Another turn committing its work, again and again; not counted
  const transaction = office.db.transaction.bind(office.db);
  let stop = false;
  let written = 0;
  const counter = counting(office.db);
  const writer = (async () => {
    while (writing && !stop) {
      await transaction(async tx => {
        for (let i = 0; i < 20; i++) {
          await tx.execute({
            sql: `INSERT INTO conversations (worker_id, thread_id, role, content, metadata, created_at)
                  VALUES ('writer', 't', 'assistant', ?, '{}', ?)`,
            args: ['x'.repeat(2000), new Date().toISOString()],
          });
        }
      });
      written++;
    }
  })();

  const times: number[] = [];
  const queries: number[] = [];
  for (let r = 0; r < ROUNDS; r++) {
    counter.reset();
    const start = performance.now();
    await round();
    times.push(performance.now() - start);
    queries.push(counter.count());
  }
  stop = true;
  await writer;
  scheduler.close();
  await office.close();
  fs.rmSync(dir, { recursive: true, force: true });
  return {
    agents,
    writing,
    queriesPerRound: median(queries),
    msPerRound: Number(median(times).toFixed(2)),
    writerCommits: written,
  };
}

async function main() {
  Logger.configure({ level: 'error' });
  const results = [];
  for (const writing of [false, true]) {
    for (const agents of SIZES) {
      results.push(await measure(agents, writing));
    }
  }
  console.table(results);
}

void main();
