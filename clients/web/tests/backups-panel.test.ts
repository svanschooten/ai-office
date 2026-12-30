import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const NAME = 'ai-office-3f9a00aa-2026-12-30T214500Z.db.gz';
const backup = { name: NAME, madeAt: '2026-12-30T21:45:00.000Z', bytes: 13_800_000, own: true };
const checked = {
  ...backup,
  office: '0.8.0',
  usable: true,
  files: 12,
  keys: ['backend openai'],
  projects: [{ name: 'Shop\u202E', folder: '/work/shop' }],
};
const settings = { keep: 'spread', last: 7, days: 7, weeks: 0, months: 12, years: 10 };

const api = {
  getSettings: vi.fn(),
  patchSettings: vi.fn(),
  getBackups: vi.fn(),
  postBackups: vi.fn(),
  postBackupsCheck: vi.fn(),
};
let admin = true;
vi.mock('@/api/client', () => ({ api, may: () => admin, describeError: (error: unknown) => String(error) }));
const { default: BackupsPanel } = await import('@/components/health/BackupsPanel.vue');

let page: ReturnType<typeof mount>;
beforeEach(() => {
  admin = true;
  Object.values(api).forEach(each => each.mockReset());
});
afterEach(() => page.unmount());

async function open(folder?: string, items = [backup]) {
  api.getSettings.mockResolvedValue({ settings: { backups: { ...settings, folder } } });
  api.getBackups.mockResolvedValue({ folder, items: folder === undefined ? [] : items });
  page = mount(BackupsPanel, {
    global: { plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]] },
    attachTo: document.body,
  });
  await flushPromises();
}
const button = (text: string) => page.findAll('button').find(b => b.text() === text);
const submit = async () => {
  await page.get('form').trigger('submit');
  await flushPromises();
};

it('is off until a folder is chosen, and says first what goes there', async () => {
  await open();
  expect(page.text()).toContain('Off');
  expect(button('Make one now')).toBeUndefined();
  expect(button('Turn on')!.attributes('disabled')).toBeDefined();

  api.patchSettings.mockRejectedValueOnce(
    new ApiRequestError('Confirm it', 409, 'confirmation_required', [
      { path: 'backups.folder', message: 'The text of every project goes there.' },
    ])
  );
  await page.get('input').setValue(' /mnt/backup ');
  await submit();
  expect(api.patchSettings.mock.lastCall!.slice(0, 2)).toEqual([{ backups: { folder: '/mnt/backup', keep: 'spread' } }, {}]);
  const dialog = document.querySelector('[role=dialog]')!;
  expect(dialog.textContent).toContain('Put backups there?');
  expect(dialog.textContent).toContain('The text of every project goes there.');

  api.patchSettings.mockResolvedValue({});
  [...dialog.querySelectorAll('button')].find(b => b.textContent === 'Agree and save')!.click();
  await flushPromises();
  expect(api.patchSettings.mock.lastCall![1]).toEqual({ confirm: 'backups.folder' });
});

it('sends only the numbers that go with what to keep', async () => {
  await open('/mnt/backup');
  api.patchSettings.mockResolvedValue({});
  await page.get('select').setValue('last');
  await page.get('input[type=number]').setValue(3);
  await submit();
  expect(api.patchSettings.mock.lastCall![0]).toEqual({ backups: { folder: '/mnt/backup', keep: 'last', last: 3 } });
  await page.get('select').setValue('custom');
  expect(page.findAll('input[type=number]')).toHaveLength(4);
  await submit();
  expect(api.patchSettings.mock.lastCall![0]).toEqual({
    backups: { folder: '/mnt/backup', keep: 'custom', days: 7, weeks: 0, months: 12, years: 10 },
  });
});

it('makes one, and says what is not in it and how to go back', async () => {
  await open('/mnt/backup');
  api.postBackups.mockResolvedValue({ ...checked, removed: ['old'] });
  await button('Make one now')!.trigger('click');
  await flushPromises();
  const said = page.get('.looked').text();
  expect(said).toContain('backend openai');
  expect(said).toContain('Shop⟨U+202E⟩: /work/shop');
  expect(said).toContain('gone: 1');
  expect(said).toContain(`ai-office backup restore ${NAME}`);
  expect(api.getBackups).toHaveBeenCalledTimes(2);
});

it('says no more of a backup once another folder is chosen', async () => {
  await open('/mnt/backup');
  api.postBackupsCheck.mockResolvedValue(checked);
  await button('Check')!.trigger('click');
  await flushPromises();
  expect(page.find('.looked').exists()).toBe(true);
  api.patchSettings.mockResolvedValue({});
  api.getSettings.mockResolvedValue({ settings: { backups: { ...settings, folder: '/mnt/other' } } });
  await page.get('input').setValue('/mnt/other');
  await submit();
  expect(page.find('.looked').exists()).toBe(false);
});

it('gives no command to restore one that this version can not open', async () => {
  await open('/mnt/backup');
  api.postBackupsCheck.mockResolvedValue({ ...checked, usable: false });
  await button('Check')!.trigger('click');
  await flushPromises();
  expect(api.postBackupsCheck.mock.lastCall![0]).toEqual({ name: NAME });
  expect(page.get('.looked').text()).toContain('newer than this office');
  expect(page.find('.command').exists()).toBe(false);
});

it('shows why one failed, and the newest five until asked for all', async () => {
  const items = Array.from({ length: 7 }, (_, i) => ({ ...backup, name: `b${i}`, own: i > 0 }));
  await open('/mnt/backup', items);
  expect(page.findAll('tbody tr')).toHaveLength(5);
  expect(page.findAll('tbody tr')[0]!.text()).toContain('of another office');
  await button('Show all 7')!.trigger('click');
  expect(page.findAll('tbody tr')).toHaveLength(7);
  api.postBackups.mockRejectedValue(new Error('Is its disk connected?'));
  await button('Make one now')!.trigger('click');
  await flushPromises();
  expect(page.text()).toContain('Is its disk connected?');
});

it('is not there without the admin scope', async () => {
  admin = false;
  await open('/mnt/backup');
  expect(page.find('section').exists()).toBe(false);
  expect(api.getSettings).not.toHaveBeenCalled();
});
