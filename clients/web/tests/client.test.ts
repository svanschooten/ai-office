import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A fresh page: the module, with the daemon's answers to it. */
async function page() {
  vi.resetModules();
  const client = await import('@/api/client');
  // The page's own copies of the classes, as `instanceof` compares them
  const errors = await import('@svanschooten/ai-office-contract');
  return {
    ...client,
    refuse: (status: number, message = 'no') => new errors.ApiRequestError(message, status),
    unreachable: () => new errors.UnreachableError('down'),
    status: vi.spyOn(client.api, 'getOfficeStatus').mockResolvedValue({} as never),
    open: vi
      .spyOn(client.api, 'postAuthSession')
      .mockResolvedValue({ name: 'laptop', scopes: ['read', 'interact'] } as never),
    close: vi.spyOn(client.api, 'deleteAuthSession').mockResolvedValue(undefined as never),
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('signing in', () => {
  it('keeps who it is, and what they may, but never the token', async () => {
    const first = await page();
    expect(first.session.status).toBe('checking');
    await first.signIn('aio_secret');
    expect(first.open).toHaveBeenCalledWith({ token: 'aio_secret', remember: false });
    expect(first.session).toMatchObject({ status: 'signed-in', name: 'laptop' });
    expect([first.may('interact'), first.may('admin')]).toEqual([true, false]);
    expect(JSON.stringify({ ...localStorage })).not.toContain('aio_secret');

    // Opened again: the cookie still holds
    const again = await page();
    await again.checkSession();
    expect(again.session).toMatchObject({
      status: 'signed-in',
      name: 'laptop',
      scopes: ['read', 'interact'],
    });
  });

  it('stays signed out with a token that is refused', async () => {
    const { signIn, open, refuse, session, checkSession, status } = await page();
    status.mockRejectedValue(refuse(401));
    await checkSession();
    open.mockRejectedValue(refuse(401));
    await expect(signIn('wrong')).rejects.toThrow('no');
    expect(session.status).toBe('signed-out');
    expect(localStorage.length).toBe(0);
  });

  it('works where the browser may not remember, and lets the daemon decide', async () => {
    const denied = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('localStorage', { getItem: denied, setItem: denied, removeItem: denied });
    const { signIn, checkSession, session, may, signedOut } = await page();
    await signIn('aio_secret');
    expect(session.name).toBe('laptop');
    await checkSession();
    expect(session).toMatchObject({ status: 'signed-in', name: undefined, scopes: [] });
    expect(may('admin')).toBe(true);
    signedOut();
    expect(session.status).toBe('signed-out');
  });

  it('shows the app while the daemon is down', async () => {
    const { checkSession, session, status, unreachable } = await page();
    status.mockRejectedValue(unreachable());
    await checkSession();
    expect(session.status).toBe('signed-in');
  });
});

it('signs out here even when the daemon can not be told', async () => {
  const { signIn, signOut, close, session, unreachable } = await page();
  await signIn('aio_secret');
  close.mockRejectedValue(unreachable());
  await expect(signOut()).rejects.toThrow('down');
  expect(session).toMatchObject({ status: 'signed-out', name: undefined, scopes: [] });
  expect(localStorage.length).toBe(0);
});

it('sends the header without which the daemon refuses the cookie', async () => {
  const fetched = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.json({ status: 'ok' }));
  vi.resetModules();
  const { api } = await import('@/api/client');
  await api.getHealth();
  const headers = new Headers(fetched.mock.lastCall?.[1]?.headers);
  expect(headers.get('x-requested-with')).toBe('ai-office-web');
});

it('says what went wrong in words for a user', async () => {
  const { describeError, isUnauthorized, refuse, unreachable } = await page();
  expect(describeError(unreachable())).toContain('Is it running?');
  expect(describeError(refuse(412, 'version mismatch'))).toContain('It changed since');
  expect(describeError(refuse(409, 'Name is taken'))).toBe('Name is taken');
  expect(describeError(new Error('odd'))).toBe('odd');
  expect(describeError('text')).toBe('text');
  expect(isUnauthorized(refuse(401))).toBe(true);
  expect(isUnauthorized(refuse(403))).toBe(false);
});
