import { describe, it, expect, vi } from 'vitest';
import { stopDaemon } from '../../src/cli/commands/daemon';

describe('stop', () => {
  it('waits until the daemon no longer answers', async () => {
    const client = {
      stopDaemon: vi.fn().mockResolvedValue({ message: 'Stopping' }),
      getHealth: vi
        .fn()
        .mockResolvedValueOnce({ status: 'ok' })
        .mockResolvedValueOnce({ status: 'ok' })
        .mockRejectedValue(new Error('refused')),
    };

    await stopDaemon(client, 1000, 1);

    expect(client.getHealth).toHaveBeenCalledTimes(3);
  });

  it('fails when the daemon keeps answering', async () => {
    const client = {
      stopDaemon: vi.fn().mockResolvedValue({ message: 'Stopping' }),
      getHealth: vi.fn().mockResolvedValue({ status: 'ok' }),
    };

    await expect(stopDaemon(client, 20, 1)).rejects.toThrow('did not stop');
  });
});
