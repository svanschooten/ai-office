import { describe, expect, it } from 'vitest';
import { GlobalConfigSchema } from '@svanschooten/ai-office-core/config/schemas';
import { day, toKeep } from '../../../src/runtime/backup/rotation';

const settings = (given: object = {}) =>
  GlobalConfigSchema.parse({ backups: given }).backups;

/** What is left after a backup each day, each time removing what may go. */
function after(days: number, given: object, skip = (_: number) => false) {
  let there: Date[] = [];
  for (let n = 0; n < days; n++) {
    if (skip(n)) continue;
    there.push(new Date(2024, 0, 1 + n, 9));
    there = [...toKeep(there, settings(given))];
  }
  return there.map(day).sort().reverse();
}

describe('toKeep', () => {
  it('keeps a week of days, a year of months, and every year', () => {
    // 1 January 2024 to 30 December 2026
    expect(after(1095, {})).toEqual([
      '2026-12-30',
      '2026-12-29',
      '2026-12-28',
      '2026-12-27',
      '2026-12-26',
      '2026-12-25',
      '2026-12-24',
      '2026-11-30',
      '2026-10-31',
      '2026-09-30',
      '2026-08-31',
      '2026-07-31',
      '2026-06-30',
      '2026-05-31',
      '2026-04-30',
      '2026-03-31',
      '2026-02-28',
      '2026-01-31',
      '2025-12-31',
      '2024-12-31',
    ]);
  });

  it('keeps the last so many', () => {
    expect(after(100, { keep: 'last', last: 3 })).toHaveLength(3);
  });

  it('keeps your own numbers', () => {
    expect(
      after(60, { keep: 'custom', days: 2, weeks: 3, months: 0, years: 0 })
    ).toEqual(['2024-02-29', '2024-02-28', '2024-02-25', '2024-02-18']);
  });

  it('never removes the newest', () => {
    const none = { keep: 'custom', days: 0, weeks: 0, months: 0, years: 0 };
    expect(after(5, none)).toEqual(['2024-01-05']);
  });

  it('loses nothing for the time the office was off', () => {
    const left = after(100, {}, n => n >= 10 && n < 98);
    expect(left).toEqual([
      '2024-04-09',
      '2024-04-08',
      '2024-01-10',
      '2024-01-09',
      '2024-01-08',
      '2024-01-07',
      '2024-01-06',
    ]);
  });
});
