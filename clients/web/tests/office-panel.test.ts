import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const query = (data: unknown) => ({ data: ref(data), error: ref(null), isLoading: ref(false) });
const settings = query({
  view: {
    settings: { web: { allow_private: false }, names_file: 'x', embedding_model: 'hash' },
    fileOnly: ['names_file'],
    restartOnly: [],
    restart: { needed: false, keys: [] },
    localModels: ['~/.ai-office/models/mine'],
  },
  etag: '1',
});
const names = query({ names: ['Ann', 'Bob'], etag: '7' });
vi.mock('@/api/settings', () => ({
  useCeoModel: () => ({ data: { value: undefined } }),
  useSettings: () => settings,
  useNames: () => names,
  useSettingsSchema: () =>
    query({
      settings: {
        properties: {
          names_file: { type: 'string', 'x-hidden': true },
          embedding_model: { type: 'string', examples: ['hash'] },
          web: { type: 'object', properties: { allow_private: { type: 'boolean' } } },
        },
      },
      definitions: {},
    }),
}));
const api = { patchSettings: vi.fn(), putSettingsNames: vi.fn() };
vi.mock('@/api/client', () => ({ api, may: () => true, describeError: String }));

const { default: OfficePanel } = await import('@/components/settings/OfficePanel.vue');
let view: ReturnType<typeof mount>;
beforeEach(() => {
  api.patchSettings.mockReset();
  view = mount(OfficePanel, {
    attachTo: document.body,
    global: { plugins: [VueQueryPlugin], stubs: { RestartButtons: true } },
  });
});
afterEach(() => view.unmount());
const button = (text: string) =>
  [...document.querySelectorAll('button')].find(b => b.textContent?.includes(text))!;

it('saves what gives workers more reach only once you agree', async () => {
  api.patchSettings.mockRejectedValueOnce(
    new ApiRequestError('Confirm', 409, 'confirmation_required', [
      { path: 'web.allow_private', message: 'Workers can open your router.' },
    ])
  );
  await view.get('#setting-web-allow_private').setValue(true);
  await view.get('form').trigger('submit');
  await flushPromises();
  expect(document.body.textContent).toContain('Workers can open your router.');

  button('Go back').click();
  await flushPromises();
  expect(document.body.textContent).not.toContain('Workers can open your router.');
  expect(api.patchSettings).toHaveBeenCalledTimes(1);

  api.patchSettings
    .mockRejectedValueOnce(
      new ApiRequestError('Confirm', 409, 'confirmation_required', [
        { path: 'web.allow_private', message: 'Workers can open your router.' },
      ])
    )
    .mockResolvedValueOnce({});
  await view.get('form').trigger('submit');
  await flushPromises();
  button('Agree and save').click();
  await flushPromises();
  expect(api.patchSettings).toHaveBeenLastCalledWith(
    { web: { allow_private: true } },
    { confirm: 'web.allow_private' },
    { ifMatch: '1' }
  );
  expect(view.text()).toContain('No changes.');
});

it('offers your own models, and the names instead of their file', async () => {
  const options = view.findAll('#setting-embedding_model option').map(o => o.text());
  expect(options).toEqual(['hash', '~/.ai-office/models/mine', 'Another…']);
  expect(view.text()).not.toContain('Names file');

  api.putSettingsNames.mockResolvedValue({});
  await view.get('#worker-names').setValue('Zoë\n\n Bob ');
  button('Save names').closest('form')!.dispatchEvent(new Event('submit'));
  await flushPromises();
  expect(api.putSettingsNames).toHaveBeenCalledWith({ names: ['Zoë', 'Bob'] }, { ifMatch: '7' });
});
