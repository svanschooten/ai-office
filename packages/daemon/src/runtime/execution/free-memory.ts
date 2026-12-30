import * as fs from 'node:fs';

/** The limit and use of a container's own memory: cgroup v2, then v1. */
const CGROUPS = [
  {
    limit: '/sys/fs/cgroup/memory.max',
    used: '/sys/fs/cgroup/memory.current',
    stat: '/sys/fs/cgroup/memory.stat',
    cache: /^inactive_file (\d+)$/m,
  },
  {
    limit: '/sys/fs/cgroup/memory/memory.limit_in_bytes',
    used: '/sys/fs/cgroup/memory/memory.usage_in_bytes',
    stat: '/sys/fs/cgroup/memory/memory.stat',
    cache: /^total_inactive_file (\d+)$/m,
  },
];

const MB = 1024 * 1024;

const readFile = (file: string) => fs.readFileSync(file, 'utf8');

/**
 * The memory, in MB, that programs can still get without swapping, as Linux
 * counts it (in WSL that of its virtual machine, which all distributions
 * share). In a container with a limit of its own, no more than what is left
 * of that. Undefined where it can't be read, such as on a Mac.
 */
export function freeMemoryMb(
  read: (file: string) => string = readFile
): number | undefined {
  const text = (file: string) => {
    try {
      return read(file);
    } catch {
      return '';
    }
  };
  const number = (found: string | undefined) =>
    found === undefined || !/^\d+$/.test(found) ? undefined : Number(found);

  const free: number[] = [];
  const available = number(
    /^MemAvailable:\s+(\d+) kB$/m.exec(text('/proc/meminfo'))?.[1]
  );
  if (available !== undefined) free.push(available * 1024);
  // The root of a host has no such files, and a limit of `max` is none
  for (const { limit, used, stat, cache } of CGROUPS) {
    const most = number(text(limit).trim());
    const now = number(text(used).trim());
    if (most === undefined || now === undefined) continue;
    // What it only keeps of files is given back when something needs it
    const kept = number(cache.exec(text(stat))?.[1]) ?? 0;
    free.push(Math.max(0, most - now + kept));
    break;
  }
  return free.length === 0 ? undefined : Math.floor(Math.min(...free) / MB);
}
