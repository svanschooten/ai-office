import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { defineComponent, h, reactive, ref } from 'vue';

const live = reactive({ restarting: undefined as string | undefined });
const restartAsked = vi.fn();
vi.mock('@/api/live', () => ({ live, restartAsked }));
const api = { postSettingsServerKeep: vi.fn(), postSettingsServerUndo: vi.fn() };
vi.mock('@/api/client', () => ({ api, may: () => true, describeError: String }));
const data = ref<unknown>({ view: {} });
vi.mock('@/api/settings', () => ({ useSettings: () => ({ data }) }));

const { default: TrialBanner } = await import('@/components/settings/TrialBanner.vue');
const { default: ChoiceField } = await import('@/components/settings/ChoiceField.vue');

it('offers to keep or undo new server settings while they are on trial', async () => {
  const view = mount(TrialBanner, { global: { plugins: [VueQueryPlugin] } });
  expect(view.text()).toBe('');
  data.value = { view: { serverTrial: { until: new Date(Date.now() + 61_000).toISOString() } } };
  await flushPromises();
  expect(view.text()).toMatch(/1:0\d/);
  const [undo, keep] = view.findAll('button');
  await keep!.trigger('click');
  expect(api.postSettingsServerKeep).toHaveBeenCalled();
  await flushPromises();
  await undo!.trigger('click');
  await flushPromises();
  expect(restartAsked).toHaveBeenCalledWith('now');
  view.unmount();
});

const field = (choices: object, start?: unknown) => {
  const value = ref(start);
  const view = mount(
    defineComponent(() => () =>
      h(ChoiceField, {
        id: 'x',
        choices: choices as never,
        disabled: false,
        modelValue: value.value,
        'onUpdate:modelValue': (v: unknown) => (value.value = v),
      })
    )
  );
  return { value, view };
};

it('takes a known value or a list of your own', async () => {
  const { value, view } = field(
    { options: [{ value: true, label: 'Here' }, { value: false, label: 'None' }], own: 'These' },
    '10.0.0.1'
  );
  // One address reads as a list of one, and is not changed by that
  expect(view.get('textarea').element.value).toBe('10.0.0.1');
  expect(value.value).toBe('10.0.0.1');
  await view.get('textarea').setValue('10.0.0.1\n10.0.0.2\n');
  expect(value.value).toEqual(['10.0.0.1', '10.0.0.2']);
  await view.get('textarea').setValue('');
  expect(value.value).toBeUndefined();
  expect(view.find('textarea').exists()).toBe(true);
  await view.get('select').setValue('1');
  expect(value.value).toBe(false);
  await view.get('select').setValue('none');
  expect(value.value).toBeUndefined();
  expect(view.find('textarea').exists()).toBe(false);
});

it('takes the parts of a value, and shows one only the file can set', async () => {
  const tls = field({
    options: [{ value: 'self-signed', label: 'Made' }],
    own: 'Mine',
    fields: { cert: 'Certificate file', key: 'Key file' },
  });
  await tls.view.get('select').setValue('own');
  await tls.view.get('#x-cert').setValue('/c.pem');
  await tls.view.get('#x-key').setValue('/k.pem');
  expect(tls.value.value).toEqual({ cert: '/c.pem', key: '/k.pem' });

  const socket = field({ options: [{ value: true, label: 'Yes' }] }, '/run/my.sock');
  expect(socket.view.get('select').element.selectedOptions[0]!.text.trim()).toBe('Set in config.yaml: /run/my.sock');
});
