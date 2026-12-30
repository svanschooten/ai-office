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

  it.each([
    ['v2', 'memory.max', 'memory.current', 'memory.stat', ''],
    [
      'v1',
      'memory/memory.limit_in_bytes',
      'memory/memory.usage_in_bytes',
      'memory/memory.stat',
      'total_',
    ],
  ])(
    'is no more than a container has left, cgroup %s',
    (_, limit, used, stat, prefix) => {
      const files = {
        '/proc/meminfo': MEMINFO,
        [`/sys/fs/cgroup/${limit}`]: `${2048 * MB}\n`,
        [`/sys/fs/cgroup/${used}`]: `${1500 * MB}\n`,
        [`/sys/fs/cgroup/${stat}`]: `anon 5\n${prefix}inactive_file ${200 * MB}\n`,
      };
      expect(from(files)).toBe(748);
      // A limit above what the machine has says nothing
      files[`/sys/fs/cgroup/${limit}`] = '9223372036854771712';
      expect(from(files)).toBe(6857);
    }
  );

  it('knows a container without a limit', () => {
    expect(
      from({
        '/proc/meminfo': MEMINFO,
        '/sys/fs/cgroup/memory.max': 'max\n',
        '/sys/fs/cgroup/memory.current': '1000\n',
      })
    ).toBe(6857);
  });

  it('is unknown where nothing tells', () => {
    expect(from({})).toBeUndefined();
    expect(from({ '/proc/meminfo': 'MemFree: 5 kB\n' })).toBeUndefined();
  });
});
