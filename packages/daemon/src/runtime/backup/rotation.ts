/** Which backups to keep (ADR-037). */
import type { GlobalConfig } from '@svanschooten/ai-office-core/config';

export type BackupSettings = GlobalConfig['backups'];

interface Spread {
  days: number;
  weeks: number;
  months: number;
  years: number;
}

/** A day each for a week, a month each for a year, and every year. */
const SPREAD: Spread = { days: 7, weeks: 0, months: 12, years: Infinity };

const two = (n: number) => String(n).padStart(2, '0');
const month = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}`;
export const day = (d: Date) => `${month(d)}-${two(d.getDate())}`;

/** The day its week began, on Monday. */
function week(d: Date): string {
  const monday = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return day(monday);
}

const PERIODS: Record<keyof Spread, (d: Date) => string> = {
  days: day,
  weeks: week,
  months: month,
  years: d => String(d.getFullYear()),
};

/**
 * Of backups made at these times, those to keep. The newest of a period stands
 * for it, and only periods with a backup count: an office that was off for a
 * month loses none for that. The newest of all always stays.
 */
export function toKeep(
  times: readonly Date[],
  settings: Omit<BackupSettings, 'folder'>
): Set<Date> {
  const newest = [...times].sort((a, b) => b.getTime() - a.getTime());
  if (settings.keep === 'last') return new Set(newest.slice(0, settings.last));
  const spread = settings.keep === 'custom' ? settings : SPREAD;
  const kept = new Set(newest.slice(0, 1));
  for (const [name, periodOf] of Object.entries(PERIODS)) {
    const seen = new Set<string>();
    for (const time of newest) {
      if (seen.size >= spread[name as keyof Spread]) break;
      const period = periodOf(time);
      if (seen.has(period)) continue;
      seen.add(period);
      kept.add(time);
    }
  }
  return kept;
}
