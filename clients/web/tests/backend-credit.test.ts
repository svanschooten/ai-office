import type { BackendCredit as Credit } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';

const api = { getBackendsByIdCredit: vi.fn(), postBackendsByIdCredit: vi.fn() };
vi.mock('@/api/client', () => ({ api, describeError: (e: unknown) => (e as Error).message }));
const { default: BackendCredit } = await import('@/components/settings/BackendCredit.vue');

async function show(credit: Credit) {
  api.getBackendsByIdCredit.mockResolvedValue(credit);
  const view = mount(BackendCredit, {
    props: { id: 'venice' },
    global: { plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]] },
  });
  await flushPromises();
  return view;
}
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

beforeEach(() => {
  for (const call of Object.values(api)) call.mockReset();
});

it('shows the amounts and their age, and reads them again on the button', async () => {
  const view = await show({
    state: 'told',
    amounts: [{ amount: 12.3, unit: 'USD' }, { amount: 4, unit: 'DIEM', note: 'for today' }],
    read_at: ago(4),
    next_seconds: 60,
  });
  expect(view.text()).toContain('$12.30, 4 DIEM for today');
  expect(view.text()).toContain('read 4 min ago');
  api.postBackendsByIdCredit.mockResolvedValue({
    state: 'told', amounts: [{ amount: -0.5, unit: 'USD' }], read_at: ago(0), next_seconds: 300,
  });
  await view.get('button').trigger('click');
  await flushPromises();
  expect(api.postBackendsByIdCredit).toHaveBeenCalledWith('venice');
  expect(view.text()).toContain('-$0.50');
  expect(view.text()).toContain('just now');
  view.unmount();
});

it('keeps the last amount when a reading fails', async () => {
  const view = await show({
    state: 'told', amounts: [{ amount: 1, unit: 'USD' }], read_at: ago(20), problem: "Venice can't be reached.", next_seconds: 60,
  });
  expect(view.text()).toContain('$1.00');
  expect(view.text()).toContain('read 20 min ago');
  expect(view.text()).toContain("Venice can't be reached.");
  view.unmount();
});

it('says why it is not told, with links and without a button', async () => {
  const view = await show({
    state: 'other_key', why: 'Not left.', other_key: 'Can do more.', links: [{ text: 'About', url: 'https://example.com/' }],
  });
  expect(view.text()).toContain('Not left.');
  expect(view.text()).toContain('Can do more.');
  expect(view.get('a').attributes('href')).toBe('https://example.com/');
  expect(view.find('button').exists()).toBe(false);
  view.unmount();
});
