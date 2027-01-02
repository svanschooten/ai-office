/**
 * Photos and files chosen to be sent along (design/PHOTOS.md). Each goes to the
 * office by itself, and what is sent names it. A tray belongs to one thing
 * being written, and outlasts its form like the text does (lib/drafts.ts).
 */
import {
  answerError,
  type PostUploadsQuery,
  type PostUploadsResponse,
} from '@svanschooten/ai-office-contract';
import { reactive } from 'vue';
import { api } from '@/api/client';

/** The same as the office takes, so that no time goes to sending what it refuses. */
export const MAX_FILES = 10;
export const MAX_BYTES = 10 * 1024 * 1024;

/** What the files will be sent with: it says who may, and which models get them. */
export type SentWith = Omit<PostUploadsQuery, 'name'> & {
  /** Of a new small job, when chosen instead of the position's. */
  backend?: string | undefined;
  model?: string | undefined;
};

export interface Chosen {
  key: number;
  file: File;
  name: string;
  image: boolean;
  status: 'uploading' | 'done' | 'failed';
  /** Of the upload, from 0 to 1. */
  progress: number;
  /** At the office, once it is there. */
  id: string | undefined;
  /** What went wrong, in the office's words. */
  error: string | undefined;
  /** Whether trying again could end otherwise. */
  retry: boolean;
  warnings: string[];
  /** A small picture for this page only: the file itself is not changed. */
  thumb: string | undefined;
}

export interface Tray {
  items: Chosen[];
  /** Why the last files chosen weren't all taken. */
  note: string;
}

const trays = new Map<string, Tray>();
const running = new Map<number, XMLHttpRequest>();
let count = 0;

export function trayOf(key: string): Tray {
  let tray = trays.get(key);
  if (tray === undefined) {
    tray = reactive<Tray>({ items: [], note: '' });
    trays.set(key, tray);
  }
  return tray;
}

export const idsOf = (tray: Tray): string[] => tray.items.flatMap(item => item.id ?? []);

/** Whether to wait with sending: one is on its way, or didn't get there. */
export const holding = (tray: Tray): boolean => tray.items.some(item => item.status !== 'done');

/** The `files` of what is sent. */
export function filesOf(tray: Tray): { files?: string[] } {
  const ids = idsOf(tray);
  return ids.length === 0 ? {} : { files: ids };
}

/** What was sent is the office's now: take it off the tray. */
export function sentAway(tray: Tray, { files = [] }: { files?: string[] }): void {
  tray.items = tray.items.filter(item => item.id === undefined || !files.includes(item.id));
  tray.note = '';
}

export function addFiles(tray: Tray, files: Iterable<File>, sent: SentWith): void {
  tray.note = '';
  for (const file of files) {
    if (tray.items.length >= MAX_FILES) {
      tray.note = `At most ${MAX_FILES} files go at a time: the rest were left out.`;
      return;
    }
    const length = tray.items.push({
      key: ++count,
      file,
      name: file.name,
      image: file.type.startsWith('image/'),
      status: 'uploading',
      progress: 0,
      id: undefined,
      error: undefined,
      retry: false,
      warnings: [],
      thumb: undefined,
    });
    const item = tray.items[length - 1]!;
    void showPicture(item);
    upload(tray, item, sent);
  }
}

export function upload(tray: Tray, item: Chosen, sent: SentWith): void {
  Object.assign(item, { status: 'uploading', progress: 0, error: undefined });
  if (item.file.size > MAX_BYTES) {
    Object.assign(item, { status: 'failed', retry: false, error: 'is larger than 10 MB' });
    return;
  }
  const query = new URLSearchParams({ name: item.name, for: sent.for });
  if (sent.project !== undefined) query.set('project', sent.project);
  if (sent.position !== undefined && sent.position !== '') query.set('position', sent.position);

  // Not `fetch`, which doesn't say how far it is
  const request = new XMLHttpRequest();
  running.set(item.key, request);
  request.open('POST', `/api/v1/uploads?${query.toString()}`);
  request.setRequestHeader('x-requested-with', 'ai-office-web');
  request.setRequestHeader('content-type', 'application/octet-stream');
  request.upload.onprogress = event => {
    if (event.lengthComputable) item.progress = event.loaded / event.total;
  };
  const fail = (error: string, retry: boolean) => Object.assign(item, { status: 'failed', error, retry });
  request.onload = () => {
    running.delete(item.key);
    if (request.status !== 201) {
      const { message } = answerError(request.status, request.responseText);
      // The file's name is shown beside it: what is left reads on from that
      fail(message.replace(/^Validation failed for field '\w+': /, ''), request.status >= 500 || request.status === 429);
      return;
    }
    const kept = JSON.parse(request.responseText) as PostUploadsResponse;
    // Taken off while it was on its way
    if (!tray.items.includes(item)) {
      discard(kept.id);
      return;
    }
    Object.assign(item, {
      status: 'done',
      id: kept.id,
      name: kept.name,
      progress: 1,
      // Which models can't see it is said once, for all of them
      warnings: kept.warnings.filter(w => !w.includes("can't see images")),
    });
  };
  request.onerror = () => {
    running.delete(item.key);
    fail('The office could not be reached.', true);
  };
  request.send(item.file);
}

const discard = (id: string) => void api.deleteUploadsById(id).catch(() => undefined);

/** Take one off, and out of the office. */
export function takeOff(tray: Tray, item: Chosen): void {
  tray.items = tray.items.filter(other => other.key !== item.key);
  tray.note = '';
  if (item.id !== undefined) {
    discard(item.id);
    return;
  }
  // When all of it is there already, it is deleted once the office names it
  const request = running.get(item.key);
  if (item.progress < 1) {
    request?.abort();
    running.delete(item.key);
  }
}

/** Signed out: the office clears away what was never sent, after a day. */
export function forgetTrays(): void {
  for (const request of running.values()) request.abort();
  running.clear();
  trays.clear();
}

/** A data URL of a small version of a picture; undefined when the browser can't. */
export async function smallPicture(blob: Blob, side = 96): Promise<string | undefined> {
  try {
    const picture = await createImageBitmap(blob);
    const scale = Math.min(1, side / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    return canvas.toDataURL('image/png');
  } catch {
    return undefined;
  }
}

async function showPicture(item: Chosen): Promise<void> {
  if (item.image) item.thumb = await smallPicture(item.file);
}

export const size = (bytes: number): string =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} kB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** A file that was sent, as its bytes: a link or picture on the page can't ask for it. */
export async function fetchSent(projectId: string, id: string, small = false): Promise<Blob> {
  const answer = await fetch(
    `/api/v1/projects/${encodeURIComponent(projectId)}/attachments/${encodeURIComponent(id)}/content${small ? '?small=true' : ''}`,
    { headers: { 'x-requested-with': 'ai-office-web' } }
  );
  if (!answer.ok) throw answerError(answer.status, await answer.text());
  return answer.blob();
}
