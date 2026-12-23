import type { Backend } from '@ai-office/contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const patch = vi.fn();
vi.mock('@/api/client', () => ({
  api: { patchBackendsById: patch },
  describeError: (error: unknown) => String(error),
}));

const { default: BackendForm } = await import('@/components/settings/BackendForm.vue');

const own: Backend = {
  id: 'own',
  type: 'openai-compatible',
  url: 'https://models.example/v1',
  timeout: 30000,
  has_api_key: true,
  api_key_source: 'secret',
  literal_api_key_stored: false,
};

const form = () =>
  mount(BackendForm, {
    props: { open: true, backend: own },
    global: {
      plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]],
      stubs: { SettingsDialog: { template: '<div><slot /></div>' } },
    },
  });

describe('BackendForm', () => {
  beforeEach(() => patch.mockReset().mockResolvedValue(own));

  it('requires the key again for another server, or its removal', async () => {
    const view = form();
    const key = view.get('input[type=password]');
    const url = view.get('input[type=url]');
    await url.setValue('https://models.example/api/v1');
    expect(key.attributes('required')).toBeUndefined();

    await url.setValue('https://other.example/v1');
    expect(key.attributes('required')).toBeDefined();
    expect(view.text()).toContain('Another server: give the key again');

    await view.get('input[type=checkbox]').setValue(true);
    expect(key.attributes('required')).toBeUndefined();
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(patch.mock.lastCall).toMatchObject([
      'own',
      { url: 'https://other.example/v1', api_key: null },
    ]);
  });
});
