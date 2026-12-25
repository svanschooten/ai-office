import { QueryClient } from '@tanstack/vue-query';
import { afterEach, expect, it, vi } from 'vitest';

const refused = {
  seq: 9,
  type: 'office.restarted',
  data: { refused: ['server'], error: 'port in use' },
};
const api = {
  getOfficeSnapshot: vi.fn(async () => ({ seq: 9 })),
  getEvents: vi.fn(async () => ({ items: [refused] })),
  stream: vi.fn(async function* (_: unknown, signal: AbortSignal) {
    await new Promise(resolve => signal.addEventListener('abort', resolve));
    yield {};
  }),
};
vi.mock('@/api/client', () => ({ api, isUnauthorized: () => false, signedOut: vi.fn() }));
const { live, dismissRefused, startLive, stopLive } = await import('@/api/live');
afterEach(stopLive);

it('tells after signing in what a restart could not use, until it is read', async () => {
  startLive(new QueryClient());
  await vi.waitFor(() =>
    expect(live.refused).toEqual({ seq: 9, settings: ['server'], error: 'port in use' })
  );
  dismissRefused();
  expect(live.refused).toBeUndefined();
  api.getEvents.mockClear();
  startLive(new QueryClient());
  await vi.waitFor(() => expect(live.known).toBe(true));
  expect(live.refused).toBeUndefined();
});
