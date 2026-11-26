import * as chokidar from 'chokidar';
import * as path from 'path';
import { Logger } from '../core/logger';

export const WATCH_DEBOUNCE_MS = 200;

/**
 * Watch the files directly in a folder (the folder itself, not a glob) and
 * call `onChange` once they settle. Also called once the watcher is ready, so
 * changes made while it started are not missed.
 */
export function watchFolder(
  dir: string,
  matches: (fileName: string) => boolean,
  onChange: () => void,
  debounceMs = WATCH_DEBOUNCE_MS
): { close(): Promise<void> } {
  let timer: NodeJS.Timeout | undefined;
  let closed = false;
  const schedule = () => {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        onChange();
      } catch (error) {
        Logger.error(`Could not reload ${dir}`, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }, debounceMs);
  };
  const watcher = chokidar.watch(dir, { ignoreInitial: true, depth: 0 });
  watcher
    .on('all', (_event, file) => {
      if (matches(path.basename(file))) schedule();
    })
    .on('ready', schedule)
    .on('error', error => {
      Logger.warn(`Watching ${dir} failed`, {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  return {
    async close() {
      closed = true;
      clearTimeout(timer);
      await watcher.close();
    },
  };
}
