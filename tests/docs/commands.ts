/** The `ai-office` commands a document shows. */
import * as fs from 'fs';

/** Words of a command line, keeping quoted text together. */
export function words(line: string): string[] {
  return Array.from(
    line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g),
    m => m[1] ?? m[2] ?? m[3]!
  );
}

/** The command lines of the shell blocks, comments and pipes cut off. */
export function shellCommands(file: string): string[] {
  const blocks = fs
    .readFileSync(file, 'utf8')
    .matchAll(/```bash\n([\s\S]*?)```/g);
  return Array.from(blocks).flatMap(block =>
    block[1]!
      .split('\n')
      .map(line => line.trim())
      .filter(line => line !== '' && !line.startsWith('#'))
  );
}

/** What a list still has to do: it may name commands that don't exist yet. */
const PLANNED = /^- \[ \] .*(?:\n {2,}.*)*/gm;

/** The commands mentioned in running text, as `code`, save in plans. */
export function inlineCommands(file: string): string[] {
  const text = fs
    .readFileSync(file, 'utf8')
    .replace(/```[\s\S]*?```/g, '')
    .replace(PLANNED, '');
  return Array.from(text.matchAll(/`(ai-office [^`]+)`/g), m => m[1]!);
}
