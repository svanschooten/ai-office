import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { api, session, signedOut, signInWithLink, takeLinkCode } from '@/api/client';
import { router } from '@/router';
import SignInView from '@/views/SignInView.vue';

const at = (url: string) => window.history.replaceState(null, '', url);
let start: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  signedOut();
  start = vi
    .spyOn(api, 'postAuthSession')
    .mockResolvedValue({ name: 'laptop', scopes: ['read'], expiresIn: 60 } as never);
});
afterEach(() => {
  vi.restoreAllMocks();
  at('/');
});

it('takes the code out of the address', () => {
  at('/sign-in?next=%2Fprojects#code=abc-_1');
  expect(takeLinkCode()).toBe('abc-_1');
  expect(window.location.href).toMatch(/\/sign-in\?next=%2Fprojects$/);
  expect(takeLinkCode()).toBeUndefined();
});

it.each(['/sign-in', '/sign-in#code=', '/sign-in#other', '/inbox#code=abc'])(
  'finds no code in %s',
  url => {
    at(url);
    expect(takeLinkCode()).toBeUndefined();
    expect(window.location.href.endsWith(url)).toBe(true);
  }
);

it('signs in with the code, and never keeps it', async () => {
  await signInWithLink('abc');
  expect(start).toHaveBeenCalledWith({ code: 'abc' });
  expect(session).toMatchObject({ status: 'signed-in', name: 'laptop', linkError: undefined });
  expect(JSON.stringify({ ...localStorage })).not.toContain('abc');
});

it('says that a link was used or is too old, and how to get another', async () => {
  start.mockRejectedValue(new ApiRequestError('no', 401));
  await signInWithLink('abc');
  expect(session.status).toBe('signed-out');
  const page = mount(SignInView, { global: { plugins: [router] } });
  expect(page.get('[role=alert]').text()).toContain('used already or is too old');
  expect(page.get('[role=alert]').text()).toContain('ai-office open');
  page.unmount();
});

it('tells other trouble as it is', async () => {
  start.mockRejectedValue(new ApiRequestError('Too many failed attempts', 429));
  await signInWithLink('abc');
  expect(session.linkError).toBe('Too many failed attempts');
});

it('takes a link opened in the tab that shows the sign-in page', async () => {
  await router.push('/sign-in?next=/workers');
  // Not the page it goes to, which loads in its own time
  const replace = vi.spyOn(router, 'replace').mockResolvedValue(undefined);
  const page = mount(SignInView, { global: { plugins: [router] } });
  at('/sign-in?next=/workers#code=later');
  window.dispatchEvent(new Event('hashchange'));
  await flushPromises();
  expect(start).toHaveBeenCalledWith({ code: 'later' });
  expect(replace).toHaveBeenCalledWith('/workers');
  page.unmount();
});

it('remembers the browser only when asked to', async () => {
  vi.spyOn(router, 'replace').mockResolvedValue(undefined);
  const page = mount(SignInView, { global: { plugins: [router] } });
  await page.get('input[type=password]').setValue(' aio_x ');
  await page.get('form').trigger('submit');
  await flushPromises();
  expect(start).toHaveBeenLastCalledWith({ token: 'aio_x', remember: false });
  await page.get('input[type=password]').setValue('aio_x');
  await page.get('input[type=checkbox]').setValue(true);
  await page.get('form').trigger('submit');
  await flushPromises();
  expect(start).toHaveBeenLastCalledWith({ token: 'aio_x', remember: true });
  page.unmount();
});
