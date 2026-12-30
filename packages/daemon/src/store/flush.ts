/** Have files on the disk itself, and not only in memory, for a power cut. */
import * as fs from 'fs';

export function flush(file: string): void {
  // Windows flushes only what is open to write
  const open = fs.openSync(file, 'r+');
  try {
    fs.fsyncSync(open);
  } finally {
    fs.closeSync(open);
  }
}

/** The names of the files in a folder, where the system can do that. */
export function flushFolder(folder: string): void {
  if (process.platform === 'win32') return;
  const open = fs.openSync(folder, 'r');
  try {
    fs.fsyncSync(open);
  } finally {
    fs.closeSync(open);
  }
}
