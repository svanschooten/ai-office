import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h, nextTick, reactive } from 'vue';
import SettingField from '@/components/settings/SettingField.vue';
import { TEXT_ERRORS } from '@/lib/settings-form';

describe('a setting edited as text', () => {
  let unmount: (() => void) | undefined;
  afterEach(() => unmount?.());

  const mount = (holder: Record<string, unknown>, unfinished: [string, string][] = []) => {
    const errors = reactive(new Map(unfinished));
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

  it('takes up text that did not parse when its form was closed', async () => {
    const field = mount({ pricing: { a: 1 } }, [['pricing', '{"a": 1, "b":']]);
    await nextTick();
    expect(field.area.value).toBe('{"a": 1, "b":');
    expect(field.errors.has('pricing')).toBe(true);
    await field.type('{"a": 2}');
    expect(field.errors.has('pricing')).toBe(false);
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

describe('a setting with known values', () => {
  it('offers them, and takes a value of your own', async () => {
    const holder = reactive({ embedding_model: 'hash' as string });
    const root = document.createElement('div');
    const app = createApp({
      render: () =>
        h(SettingField, {
          name: 'embedding_model',
          path: 'embedding_model',
          schema: {
            type: 'string',
            description: 'Only one you trust.',
            examples: ['Xenova/all-MiniLM-L6-v2', 'hash'],
          },
          definitions: {},
          holder,
          fileOnly: [],
          restartOnly: ['embedding_model'],
          problems: {},
        }),
    });
    document.body.append(root);
    app.mount(root);
    const select = root.querySelector('select')!;
    const pick = async (value: string) => {
      select.value = value;
      select.dispatchEvent(new Event('change'));
      await nextTick();
    };

    expect(select.value).toBe('hash');
    expect(root.querySelector('input')).toBeNull();
    expect(root.textContent).toContain('Only one you trust.');
    await pick('Xenova/all-MiniLM-L6-v2');
    expect(holder.embedding_model).toBe('Xenova/all-MiniLM-L6-v2');

    await pick('');
    const input = root.querySelector('input')!;
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    for (const control of [select, input]) {
      expect(control.getAttribute('aria-describedby')).toBe(
        root.querySelector('.hint')!.id
      );
    }
    input.value = 'owner/name';
    input.dispatchEvent(new Event('input'));
    await nextTick();
    expect(holder.embedding_model).toBe('owner/name');
    app.unmount();
    root.remove();
  });
});
