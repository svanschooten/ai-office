/**
 * What the team of a test made, kept in the folder of its run to compare it
 * with that of another. The team wrote these files: links aren't followed, or
 * one could bring in a file from outside its project.
 */
import * as fs from 'fs';
import * as path from 'path';
import { RUN_WORK_FOLDER } from '@svanschooten/ai-office-core/benchmarks';

const MAX_FILES = 100;
const MAX_FILE_BYTES = 1_000_000;
const MAX_BYTES = 5_000_000;
/** Text people can judge; the pictures of a page are made by the benchmark. */
const TEXT = /\.(md|txt|csv|json|ya?ml|html?|css|svg|[cm]?js|ts|py|sh|sql)$/i;

export function keepWork(
  root: string,
  seed: Record<string, string | Uint8Array>,
  folder: string
): string[] {
  const to = path.join(folder, RUN_WORK_FOLDER);
  // Of a round that was stopped before
  fs.rmSync(to, { recursive: true, force: true });
  const given = Object.values(seed).map(own => Buffer.from(own));
  const kept: string[] = [];
  let bytes = 0;
  const walk = (below: string) => {
    const entries = fs
      .readdirSync(path.join(root, below), { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const at = path.join(below, entry.name);
      // The office's own, such as .ai-office, .git and project.md
      if (/^(\.|node_modules$)/.test(entry.name) || at === 'project.md') {
        continue;
      }
      if (entry.isDirectory()) walk(at);
      if (!entry.isFile() || !TEXT.test(entry.name)) continue;
      const content = read(path.join(root, at));
      if (
        content === undefined ||
        kept.length >= MAX_FILES ||
        bytes + content.length > MAX_BYTES ||
        given.some(own => own.equals(content))
      ) {
        continue;
      }
      bytes += content.length;
      const file = path.join(to, at);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
      kept.push(at);
    }
  };
  if (fs.existsSync(root)) walk('');
  return kept;
}

function read(file: string): Buffer | undefined {
  const { O_RDONLY, O_NOFOLLOW } = fs.constants;
  let from: number | undefined;
  try {
    from = fs.openSync(file, O_RDONLY | O_NOFOLLOW);
    return fs.fstatSync(from).size > MAX_FILE_BYTES
      ? undefined
      : fs.readFileSync(from);
  } catch {
    return undefined;
  } finally {
    if (from !== undefined) fs.closeSync(from);
  }
}
