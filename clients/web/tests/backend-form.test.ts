import type { Backend } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const patch = vi.fn();
const post = vi.fn();
const models = vi.fn();
vi.mock('@/api/client', () => ({
  api: { patchBackendsById: patch, postBackends: post, getBackendsByIdModels: models },
  describeError: (error: unknown) => String(error),
}));

const { default: BackendForm } = await import('@/components/settings/BackendForm.vue');

const own: Backend = {
  id: 'own',
  type: 'openai-compatible',
  url: 'https://models.example/v1',
  timeout: 30000,
  local: false,
  has_api_key: true,
  api_key_source: 'secret',
  literal_api_key_stored: false,
};

const form = (backend: Backend | undefined = own) =>
  mount(BackendForm, {
    props: { open: true, backend },
    global: {
      plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]],
      stubs: { SettingsDialog: { template: '<div><slot /></div>' } },
    },
  });

describe('BackendForm', () => {
  beforeEach(() => [patch, post].forEach(call => call.mockReset().mockResolvedValue(own)));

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

  it('marks the models that the provider lists as private', async () => {
    models.mockResolvedValue({ items: [{ id: 'a', private: true }, { id: 'b', private: false }], next: null });
    const view = form();
    const ask = () => view.findAll('button').find(b => b.text().startsWith('Mark what'))!.trigger('click');
    await ask();
    await flushPromises();
    expect(view.text()).toContain('1 of its 2 models');
    expect(patch).not.toHaveBeenCalled();
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(patch.mock.lastCall![1]).toEqual({ private_models: ['a'] });

    models.mockResolvedValue({ items: [{ id: 'a' }], next: null });
    await ask();
    await flushPromises();
    expect(view.text()).toContain("doesn't say which");
  });

  it('asks nothing of that for a backend on this network', () => {
    expect(form({ ...own, local: true }).find('select[name=private]').exists()).toBe(false);
  });

  it('says which models can see images, and leaves the default alone', async () => {
    const view = form();
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(patch.mock.lastCall?.[1].vision_models).toBeUndefined();

    await view.get('select[name=vision]').setValue('some');
    await view.get('input[name=vision-models]').setValue('a-vl, b-vl,');
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(patch.mock.lastCall?.[1].vision_models).toEqual(['a-vl', 'b-vl']);
  });

  it('shows the models set before, and can go back to the default', async () => {
    const view = mount(BackendForm, {
      props: { open: true, backend: { ...own, vision_models: ['a-vl'] } },
      global: {
        plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]],
        stubs: { SettingsDialog: { template: '<div><slot /></div>' } },
      },
    });
    const ids = view.get<HTMLInputElement>('input[name=vision-models]');
    expect(ids.element.value).toBe('a-vl');
    await view.get('select[name=vision]').setValue('default');
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(patch.mock.lastCall?.[1].vision_models).toBeNull();
  });

  const number = (view: ReturnType<typeof form>, label: string) =>
    view.findAll('label').find(l => l.text().startsWith(label))!.get('input');

  it('adds one with what was filled in alone', async () => {
    const view = mount(BackendForm, {
      props: { open: true },
      global: {
        plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]],
        stubs: { SettingsDialog: { template: '<div><slot /></div>' } },
      },
    });
    await view.get('input[placeholder=lmstudio]').setValue(' mine ');
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(post.mock.lastCall).toEqual([{ id: 'mine', type: 'openai-compatible' }]);

    await view.get('input[type=url]').setValue('http://localhost:8080/v1');
    await view.get('input[type=password]').setValue('secret');
    await number(view, 'Calls at once').setValue('2');
    await number(view, 'Timeout').setValue('5000');
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(post.mock.lastCall).toEqual([
      {
        id: 'mine',
        type: 'openai-compatible',
        url: 'http://localhost:8080/v1',
        api_key: 'secret',
        timeout: 5000,
        limits: { max_concurrent: 2 },
      },
    ]);
    expect(view.emitted('update:open')).toEqual([[false]]);
  });

  it('sends only what changed, and null for what was emptied', async () => {
    const view = form({ ...own, api_key_env: 'KEY', priority: 3, limits: { rpm: 60 } });
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(patch.mock.lastCall).toEqual(['own', {}]);

    await view.get('input[placeholder=OPENAI_API_KEY]').setValue('');
    await number(view, 'Priority').setValue('');
    await number(view, 'Requests per minute').setValue('');
    await number(view, 'Timeout').setValue('100');
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(patch.mock.lastCall).toEqual(['own', { api_key_env: null, priority: null, limits: null, timeout: 100 }]);
  });
});
