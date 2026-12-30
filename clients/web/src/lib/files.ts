/** A project's files and what changed in them, as the web UI and the building show them. */
import type { FileDownload, SavePoint } from '@svanschooten/ai-office-contract';
import { dateTime } from './format';

/** What a save point was made for. */
export function madeFor({ reason, taskId, checkpoint, restored }: SavePoint): string {
  switch (reason) {
    case 'start':
      return 'plan approved';
    case 'task':
      return `${taskId ?? 'a task'} accepted`;
    case 'checkpoint':
      return `checkpoint ${checkpoint ?? ''} reached`;
    case 'completed':
      return 'project completed';
    case 'before_restore':
      return `before going back to ${restored ?? 'another'}`;
  }
}

export const pointName = (point: SavePoint): string => `${point.id}, ${madeFor(point)}, ${dateTime(point.createdAt)}`;

/** Why a file is there and not shown. */
export const LEFT_OUT: Record<SavePoint['leftOut'][number]['why'], string> = {
  large: 'too large',
  secret: 'can hold keys',
  repository: 'a git repository of its own',
  unreadable: 'can’t be read',
};

export const count = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;

export function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} kB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * What a worker wrote, with a sign for each character that can't be seen, or
 * that makes a text read as something else. Tabs and new lines stay.
 */
export const visible = (text: string): string => text.replace(/\r\n/g, '\n').replace(/[^\P{C}\t\n]/gu, '\uFFFD');

export interface DiffLine {
  kind: 'added' | 'removed' | 'same' | 'place';
  text: string;
}

/** The lines of one file's patch, without what git says about the file. */
export function diffLines(patch: string): DiffLine[] {
  const lines = visible(patch).split('\n');
  const first = lines.findIndex(line => line.startsWith('@@'));
  if (first === -1) return [];
  if (lines.at(-1) === '') lines.pop();
  return lines.slice(first).map((line): DiffLine => {
    if (line.startsWith('@@')) return { kind: 'place', text: line };
    const kind = line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : 'same';
    return { kind, text: line };
  });
}

/** The folders a path is in, the outermost first. */
export function trail(folder: string): { name: string; path: string }[] {
  const parts = folder === '' ? [] : folder.split('/');
  return parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join('/') }));
}

export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** Save it from the browser; as bytes, so that nothing in it is opened or run. */
export function saveFile({ name, content }: FileDownload): void {
  const bytes = Uint8Array.from(atob(content), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}
