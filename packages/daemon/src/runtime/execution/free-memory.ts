import * as fs from 'node:fs';

const readFile = (file: string) => fs.readFileSync(file, 'utf8');

/**
 * The memory, in MB, that programs can still get without swapping, as Linux
 * counts it (in WSL that of its virtual machine, which all distributions
 * share). A limit on the office itself, as a container or a service, says
 * nothing: Docker runs the sandboxes outside it. Undefined where it can't be
 * read, such as on a Mac.
 */
export function freeMemoryMb(
  read: (file: string) => string = readFile
): number | undefined {
  try {
    const found = /^MemAvailable:\s+(\d+) kB$/m.exec(read('/proc/meminfo'));
    return found === null ? undefined : Math.floor(Number(found[1]) / 1024);
  } catch {
    return undefined;
  }
}
