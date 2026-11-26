import { describe, it, expect, vi } from 'vitest';
import { stopDaemon } from '../../src/cli/commands/daemon';

describe('stop', () => {
  it('waits until the daemon no longer answers', async () => {
    const client = {
      postOfficeStop: vi.fn().mockResolvedValue({ message: 'Stopping' }),
      getHealth: vi
        .fn()
        .mockResolvedValueOnce({ status: 'ok' })
        .mockResolvedValueOnce({ status: 'ok' })
        .mockRejectedValue(new Error('refused')),
    };

    await stopDaemon(client, { waitMs: 1000, pollMs: 1 });

    expect(client.getHealth).toHaveBeenCalledTimes(3);
  });

  it('waits for a local daemon to exit, not just to stop answering', async () => {
    const client = {
      postOfficeStop: vi.fn().mockResolvedValue({
        message: 'Stopping',
        pid: 42,
        shutdownSeconds: 1,
      }),
      getHealth: vi.fn().mockRejectedValue(new Error('refused')),
    };
    // The API closed, but the stores are still being flushed
    const isAlive = vi
      .fn()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValue(false);

    await stopDaemon(client, { pollMs: 1, isAlive });

    expect(isAlive).toHaveBeenCalledTimes(3);
    expect(isAlive).toHaveBeenCalledWith(42);
  });

  it("waits as long as the daemon's shutdown timeout allows", async () => {
    vi.useFakeTimers();
    try {
      const client = {
        postOfficeStop: vi
          .fn()
          .mockResolvedValue({ pid: 42, shutdownSeconds: 90 }),
        getHealth: vi.fn(),
      };
      const stopping = stopDaemon(client, { isAlive: () => true });
      const failed = expect(stopping).rejects.toThrow('within 210s');
      await vi.advanceTimersByTimeAsync(210_000);
      await failed;
    } finally {
      vi.useRealTimers();
    }
  });

  it('fails when the daemon keeps answering', async () => {
    const client = {
      postOfficeStop: vi.fn().mockResolvedValue({ message: 'Stopping' }),
      getHealth: vi.fn().mockResolvedValue({ status: 'ok' }),
    };

    await expect(stopDaemon(client, { waitMs: 20, pollMs: 1 })).rejects.toThrow(
      'did not stop'
    );
  });
});
