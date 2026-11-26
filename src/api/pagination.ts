/** `?cursor=&limit=` on lists: pages that stay put while items come and go. */
import { z } from 'zod';
import { ApiError } from './errors';

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

export const PageQuery = z.strictObject({
  cursor: z.string().min(1).max(500).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
});

export type PageParams = z.infer<typeof PageQuery>;

export function pageOf<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    /** Pass as `cursor` for the next page; absent on the last one. */
    nextCursor: z.string().optional(),
  });
}

export interface Page<T> {
  items: T[];
  nextCursor?: string | undefined;
}

export function encodeCursor(key: string): string {
  return Buffer.from(key, 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): string {
  const key = Buffer.from(cursor, 'base64url').toString('utf8');
  if (key === '' || encodeCursor(key) !== cursor) {
    throw new ApiError('validation_error', 'Invalid cursor');
  }
  return key;
}

/** A cursor holding a sequence number. */
export function seqCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  const seq = Number(decodeCursor(cursor));
  if (!Number.isSafeInteger(seq) || seq < 0) {
    throw new ApiError('validation_error', 'Invalid cursor');
  }
  return seq;
}

/** A page of `items`, given in order of `key`, which is unique per item. */
export function paginate<T>(
  items: readonly T[],
  { cursor, limit }: PageParams,
  key: (item: T) => string
): Page<T> {
  const sorted = items
    .map(item => ({ item, key: key(item) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const after = cursor === undefined ? undefined : decodeCursor(cursor);
  const rest = after === undefined ? sorted : sorted.filter(e => e.key > after);
  return toPage(
    rest.slice(0, limit + 1),
    limit,
    e => e.key,
    e => e.item
  );
}

/**
 * A page from `limit + 1` rows fetched after the cursor: the extra one only
 * says that there is more.
 */
export function toPage<R, T = R>(
  rows: readonly R[],
  limit: number,
  key: (row: R) => string,
  item: (row: R) => T = row => row as unknown as T
): Page<T> {
  const shown = rows.slice(0, limit);
  const last = shown.at(-1);
  return {
    items: shown.map(item),
    ...(rows.length > limit && last !== undefined
      ? { nextCursor: encodeCursor(key(last)) }
      : {}),
  };
}

/** Sort key for records that are listed oldest first. */
export function byAge(record: { createdAt: string; id: string }): string {
  return `${record.createdAt}\u0000${record.id}`;
}
