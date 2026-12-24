import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, type Component } from 'vue';

const page = (ids: string[]) => ({ items: ids.map(id => ({ id, name: id })) });
const getBackends = vi.fn();
const getBackendsByIdModels = vi.fn();
vi.mock('@/api/client', () => ({
  api: { getBackends, getBackendsByIdModels },
  describeError: (error: unknown) => (error as Error).message,
}));

const { default: BackendSelect } = await import('@/components/BackendSelect.vue');
const { default: ModelSelect } = await import('@/components/ModelSelect.vue');
const { default: SettingField } = await import('@/components/settings/SettingField.vue');

const global = () => ({
  plugins: [[VueQueryPlugin, { queryClient: new QueryClient() }]] as [[typeof VueQueryPlugin, object]],
});
/** Mounts a picker that takes over what it emits, as with `v-model`. */
async function open(component: object, props: Record<string, unknown>) {
  const view = mount(component as Component, { props, global: global(), attachTo: document.body });
  await flushPromises();
  const value = () => view.emitted('update:modelValue')?.at(-1)?.[0];
  return { view, value, take: () => view.setProps({ modelValue: value() } as object) };
}
type View = Awaited<ReturnType<typeof open>>['view'];
const options = (view: View) => view.findAll('option').map(o => o.text());
const selected = (view: View) => view.get<HTMLSelectElement>('select').element.selectedOptions[0]?.text;

beforeEach(() => {
  document.body.innerHTML = '';
  getBackends.mockReset().mockResolvedValue(page(['claude', 'lmstudio']));
  getBackendsByIdModels
    .mockReset()
    .mockImplementation(async (id: string) => page(id === 'claude' ? ['opus', 'haiku'] : ['qwen']));
});

describe('BackendSelect', () => {
  it('offers the backends that are set up', async () => {
    const { view, value } = await open(BackendSelect, { modelValue: 'claude', except: undefined });
    expect(options(view)).toEqual(['claude', 'lmstudio']);
    await view.get('select').setValue('lmstudio');
    expect(value()).toBe('lmstudio');
  });

  it('keeps one that is gone and says so, and can offer none', async () => {
    const { view, value } = await open(BackendSelect, { modelValue: 'old', none: 'Not set' });
    expect(selected(view)).toBe('old (not set up)');
    expect(options(view)).toEqual(['Not set', 'old (not set up)', 'claude', 'lmstudio']);
    await view.get('select').setValue('');
    expect(value()).toBe('');
  });
});

describe('ModelSelect', () => {
  it("offers the backend's models, and those of another once that is picked", async () => {
    const { view, value, take } = await open(ModelSelect, { modelValue: 'opus', backend: 'claude' });
    expect(options(view)).toEqual(['opus', 'haiku', 'Another…']);
    await view.get('select').setValue('haiku');
    expect(value()).toBe('haiku');
    await take();
    expect(view.find('[role=status]').exists()).toBe(false);

    await view.setProps({ backend: 'lmstudio' } as object);
    await flushPromises();
    expect(selected(view)).toBe('haiku (not listed)');
    expect(view.get('[role=status]').text()).toBe("lmstudio doesn't list haiku.");
    expect(options(view)).toContain('qwen');
  });

  it('takes a name of your own, starting from the one it has', async () => {
    const { view, value, take } = await open(ModelSelect, { modelValue: 'opus', backend: 'claude' });
    await view.get('select').setValue(view.findAll('option').at(-1)!.element.value);
    const input = view.get<HTMLInputElement>('input');
    expect(value()).toBeUndefined();
    expect(input.element.value).toBe('opus');
    expect(document.activeElement).toBe(input.element);
    await input.setValue('opus-next');
    expect(value()).toBe('opus-next');
    await take();
    // Still open to type on
    expect(view.find('input').exists()).toBe(true);
    // Until the value is put back from elsewhere
    await view.setProps({ modelValue: 'opus' } as object);
    expect(view.find('input').exists()).toBe(false);
    expect(selected(view)).toBe('opus');
  });

  it('lets you type when the backend is off, unknown or not chosen', async () => {
    getBackendsByIdModels.mockRejectedValue(new Error('connection refused'));
    const off = await open(ModelSelect, { modelValue: 'opus', backend: 'claude' });
    expect(off.view.find('select').exists()).toBe(false);
    expect(off.view.get<HTMLInputElement>('input').element.value).toBe('opus');
    expect(off.view.text()).toContain("claude can't list its models now");
    expect(off.view.text()).toContain('connection refused');

    getBackendsByIdModels.mockClear();
    for (const backend of ['gone', undefined]) {
      const { view } = await open(ModelSelect, { modelValue: 'opus', backend });
      expect(view.find('input').exists()).toBe(true);
    }
    expect(getBackendsByIdModels).not.toHaveBeenCalled();
  });
});

describe('a setting that names a backend or a model', () => {
  const field = (holder: Record<string, unknown>, name: string, schema: object, fileOnly: string[] = []) =>
    mount(SettingField, {
      props: { name, path: `context.${name}`, schema: { type: 'string', ...schema }, definitions: {}, holder, fileOnly, restartOnly: [], problems: {} },
      global: global(),
    });

  it('is picked, the model from the backend beside it', async () => {
    const holder = reactive<Record<string, unknown>>({ summary_backend: 'claude' });
    const backend = field(holder, 'summary_backend', { 'x-pick': 'backend' });
    const model = field(holder, 'summary_model', { 'x-pick': 'model', 'x-backend': 'summary_backend' });
    await flushPromises();
    await model.get('select').setValue('haiku');
    expect(holder).toEqual({ summary_backend: 'claude', summary_model: 'haiku' });

    // Left out again, so its default applies
    await backend.get('select').setValue('');
    expect(holder).toEqual({ summary_model: 'haiku' });
    await flushPromises();
    expect(model.find('select').exists()).toBe(false);
  });

  it('is read-only where only the file changes it', async () => {
    const backend = field({}, 'summary_backend', { 'x-pick': 'backend' }, ['context']);
    await flushPromises();
    expect(backend.get<HTMLSelectElement>('select').element.disabled).toBe(true);
  });
});
