import type { Row } from '@libsql/client';

/** Column helpers for turning libSQL rows into typed objects. */
export function str(row: Row, column: string): string {
  return row[column] as string;
}

export function optStr(row: Row, column: string): string | undefined {
  const value = row[column];
  return value === null || value === undefined ? undefined : String(value);
}

export function json<T>(row: Row, column: string): T | undefined {
  const value = row[column];
  return value === null || value === undefined
    ? undefined
    : (JSON.parse(value as string) as T);
}

export function toJson(value: unknown): string | null {
  return value === undefined || value === null ? null : JSON.stringify(value);
}

export function now(): string {
  return new Date().toISOString();
}
