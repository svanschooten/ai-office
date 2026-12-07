/** Numbers, times and names as the UI shows them. */
import { ref } from 'vue';

/** The time, a little behind: enough for "3 min ago". */
export const now = ref(Date.now());
setInterval(() => (now.value = Date.now()), 30_000);

export function timeAgo(iso: string, at: number = now.value): string {
  const seconds = Math.round((at - Date.parse(iso)) / 1000);
  if (Number.isNaN(seconds)) return iso;
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} d ago`;
  return new Date(iso).toLocaleDateString();
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
}

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString();
}

const compact = new Intl.NumberFormat(undefined, {
  notation: 'compact',
  maximumFractionDigits: 1,
});

export function tokens(n: number | undefined): string {
  return n === undefined ? '–' : compact.format(n);
}

export function cost(n: number | undefined): string {
  if (n === undefined) return '–';
  return `$${n < 1 ? n.toFixed(4) : n.toFixed(2)}`;
}

/** `team.proposed` as "Team proposed". */
export function eventLabel(type: string): string {
  const text = type.replace(/[._]/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A short line of an event's data, for a row. */
export function eventSummary(data: unknown): string {
  if (data === null || typeof data !== 'object') {
    return data === undefined ? '' : String(data);
  }
  const record = data as Record<string, unknown>;
  for (const field of ['subject', 'title', 'reason', 'message', 'to', 'status']) {
    const value = record[field];
    if (typeof value === 'string' && value !== '') return value;
  }
  return Object.entries(record)
    .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
    .slice(0, 3)
    .map(([k, v]) => `${k}: ${String(v)}`)
    .join(' · ');
}

export function shortHash(hash: string): string {
  return hash.length > 12 ? `${hash.slice(0, 12)}…` : hash;
}
