import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick, reactive } from 'vue';
import SettingField from '@/components/settings/SettingField.vue';
import { TEXT_ERRORS } from '@/lib/settings-form';

describe('a setting edited as text', () => {
  let unmount: (() => void) | undefined;
  afterEach(() => unmount?.());

  const mount = (holder: Record<string, unknown>) => {
    const errors = reactive(new Set<string>());
    const state = reactive({ holder });
    const root = document.createElement('div');
    const app = createApp({
      render: () =>
        h(SettingField, {
          name: 'pricing',
          path: 'pricing',
          schema: { type: 'object' },
          definitions: {},
          holder: state.holder,
          fileOnly: [],
          restartOnly: [],
          problems: {},
        }),
    });
    app.provide(TEXT_ERRORS, errors);
    app.mount(root);
    unmount = () => app.unmount();
    const area = root.querySelector('textarea')!;
    const type = async (text: string) => {
      area.value = text;
      area.dispatchEvent(new Event('input'));
      await nextTick();
    };
    return { area, type, errors, state };
  };

  it('keeps what you type, and holds back a save while it does not parse', async () => {
    const holder: Record<string, unknown> = { pricing: { a: 1 } };
    const field = mount(holder);
    await field.type('{"a": 1, "b":');
    expect(field.errors.has('pricing')).toBe(true);
    expect(holder['pricing']).toEqual({ a: 1 });

    await field.type('{"a": 1, "b": 2}');
    expect(field.errors.has('pricing')).toBe(false);
    expect(holder['pricing']).toEqual({ a: 1, b: 2 });
    // Not reformatted under your cursor
    expect(field.area.value).toBe('{"a": 1, "b": 2}');
  });

  it('shows the value again when the draft is replaced', async () => {
    const field = mount({ pricing: { a: 1 } });
    await field.type('{"a":');
    expect(field.errors.has('pricing')).toBe(true);
    // As "Discard" does: a new draft with the same value
    field.state.holder = { pricing: { a: 1 } };
    await nextTick();
    expect(field.errors.has('pricing')).toBe(false);
    expect(JSON.parse(field.area.value)).toEqual({ a: 1 });
  });
});
