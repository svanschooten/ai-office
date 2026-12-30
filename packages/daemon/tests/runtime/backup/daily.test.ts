import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError } from '@svanschooten/ai-office-core/errors';
import { DailyBackups } from '../../../src/runtime/backup/daily';

let items: { madeAt: string; own: boolean }[];
let folder: string | undefined;
let now: Date;
const make = vi.fn();
const failed = vi.fn(async () => {});
const works = vi.fn(async () => {});
let daily: DailyBackups;

beforeEach(() => {
  vi.clearAllMocks();
  items = [];
  folder = '/backups';
  now = new Date(2026, 11, 30, 9);
  make.mockImplementation(async () => {
    items.unshift({ madeAt: now.toISOString(), own: true });
    return { name: 'x', removed: [] };
  });
  daily = new DailyBackups({
    backups: { list: async () => ({ folder, items: items as never }), make },
    failed,
    works,
    now: () => now,
  });
});

describe('DailyBackups', () => {
  it('makes one a day, also after days without', async () => {
    await daily.look();
    await daily.look();
    expect(make).toHaveBeenCalledTimes(1);
    now = new Date(2027, 0, 4, 0, 5);
    await daily.look();
    expect(make).toHaveBeenCalledTimes(2);
  });

  it('makes none while they are off', async () => {
    folder = undefined;
    await daily.look();
    expect(make).not.toHaveBeenCalled();
  });

  it("does not take another office's for its own", async () => {
    items = [{ madeAt: now.toISOString(), own: false }];
    await daily.look();
    expect(make).toHaveBeenCalledOnce();
  });

  it('says once that it fails, and that it works again', async () => {
    make.mockRejectedValueOnce(new Error('no disk'));
    make.mockRejectedValueOnce(new Error('no disk'));
    await daily.look();
    await daily.look();
    expect(failed.mock.calls).toEqual([['no disk']]);
    expect(works).not.toHaveBeenCalled();
    await daily.look();
    expect(works).toHaveBeenCalledOnce();
  });

  it('is quiet while the user makes one', async () => {
    make.mockRejectedValueOnce(new ConflictError('being made already'));
    await daily.look();
    expect(failed).not.toHaveBeenCalled();
  });
});
