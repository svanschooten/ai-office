import { migration001 } from './001-initial';
import { migration002 } from './002-events';

/** A numbered schema change. Never edit one that has shipped; add a new one. */
export interface Migration {
  version: number;
  name: string;
  statements: readonly string[];
}

/** All migrations, in order. Versions must be 1, 2, 3, ... */
export const MIGRATIONS: readonly Migration[] = [migration001, migration002];
