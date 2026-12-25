/** What workers wrote down for later with `write_note`, in their project's folder. */
import * as fs from 'fs';
import * as path from 'path';
import { readFileGuarded, resolveInside } from '@ai-office/core/fs-guard';

const FOLDER = '.ai-office/notes';
/** As much as is read back of one worker's notes, in characters: the last ones. */
const MAX_TEXT = 200_000;

export interface NotesFile {
  /** The name of the file, without `.md`: made from its worker's id. */
  id: string;
  updatedAt: string;
  bytes: number;
}

function nameOf(workerId: string): string {
  return (
    workerId
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'worker'
  );
}

/** Where a worker's notes live: one file per worker, by its unique id. */
export function notesPath(workerId: string): string {
  return `${FOLDER}/${nameOf(workerId)}.md`;
}

/** What `write_note` adds: the note under the time it was written. */
export function noteEntry(note: string): string {
  return `\n## ${new Date().toISOString()}\n\n${note.trim()}\n`;
}

/** Where such a note starts; a note may have headings of its own. */
const NOTE_START = /\n## \d{4}-\d\d-\d\dT[\d:.]+Z\n/;

/** The worker of these whose notes they are. */
export function writerOf<W extends { id: string }>(
  notes: Pick<NotesFile, 'id'>,
  workers: readonly W[]
): W | undefined {
  return workers.find(w => nameOf(w.id) === notes.id);
}

/**
 * The notes in a project's folder. None when the folder is gone. Links are
 * left out: they may lead out of the project.
 */
export function listNotes(root: string): NotesFile[] {
  let folder: string;
  let names: string[];
  try {
    folder = resolveInside(root, FOLDER);
    names = fs.readdirSync(folder);
  } catch {
    return [];
  }
  return names.flatMap(name => {
    const stat = fs.lstatSync(path.join(folder, name), {
      throwIfNoEntry: false,
    });
    if (!name.endsWith('.md') || stat?.isFile() !== true || stat.nlink > 1) {
      return [];
    }
    const updatedAt = stat.mtime.toISOString();
    return [{ id: name.slice(0, -3), updatedAt, bytes: stat.size }];
  });
}

/** The text of notes that `listNotes` found: all of it, or its end from the first whole note on. */
export function readNotes(
  root: string,
  { id }: Pick<NotesFile, 'id'>
): { markdown: string; truncated: boolean } {
  const text = readFileGuarded(
    root,
    resolveInside(root, `${FOLDER}/${id}.md`),
    undefined
  );
  if (text.length <= MAX_TEXT) return { markdown: text, truncated: false };
  const end = text.slice(-MAX_TEXT);
  const start = end.search(NOTE_START);
  return { markdown: start === -1 ? end : end.slice(start), truncated: true };
}
