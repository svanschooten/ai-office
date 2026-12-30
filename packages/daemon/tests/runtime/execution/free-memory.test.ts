import { describe, expect, it } from 'vitest';
import { freeMemoryMb } from '../../../src/runtime/execution/free-memory';

const MB = 1024 * 1024;
const MEMINFO = `MemTotal:       16113920 kB
MemFree:          748000 kB
MemAvailable:    7021568 kB
`;

/** Reads from these files only. */
const from = (files: Record<string, string>) =>
  freeMemoryMb(file => {
    const text = files[file];
    if (text === undefined) throw new Error('ENOENT');
    return text;
  });

describe('freeMemoryMb', () => {
  it('is what is available, not what is unused', () => {
    expect(from({ '/proc/meminfo': MEMINFO })).toBe(6857);
  });

  it('is that of the PC when the office is in a container with a limit', () => {
    // Docker on the host runs the sandboxes beside it, outside that limit
    expect(
      from({
        '/proc/meminfo': MEMINFO,
        '/sys/fs/cgroup/memory.max': `${1024 * MB}\n`,
        '/sys/fs/cgroup/memory.current': `${400 * MB}\n`,
        '/sys/fs/cgroup/memory.stat': 'inactive_file 0\n',
      })
    ).toBe(6857);
  });

  it('is unknown where nothing tells', () => {
    expect(from({})).toBeUndefined();
    expect(from({ '/proc/meminfo': 'MemFree: 5 kB\n' })).toBeUndefined();
  });
});
