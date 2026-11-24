import { randomUUID } from 'crypto';

/** A new unique id (UUID v4). Use this for every id; never build one by hand. */
export function newId(): string {
  return randomUUID();
}
