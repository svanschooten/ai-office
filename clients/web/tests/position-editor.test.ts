import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const detail = ref<unknown>();
vi.mock('@/api/settings', () => ({ usePositionDetail: () => ({ data: detail, error: ref(null) }) }));
vi.mock('@/api/queries', () => ({ useSnapshot: () => ({ data: ref(undefined) }) }));
vi.mock('@/api/client', () => ({ api: {} }));
vi.mock('@/lib/action', () => ({ useAction: () => ({ busy: ref(false), error: ref(null), run: vi.fn() }) }));

const { default: PositionEditor } = await import('@/components/settings/PositionEditor.vue');

const position = (config: object) => ({
  position: { name: 'Online', level: 'user', version: 'abcdefgh', file: 'f', warnings: [], yaml: 'id: online', config },
});

describe('PositionEditor', () => {
  it('says what a position can open, and when it does', async () => {
    detail.value = position({});
    const view = mount(PositionEditor, { props: { id: 'online' } });
    expect(view.text()).toContain('execution.network: egress');
    expect(view.text()).not.toContain('This position opens the network');

    detail.value = position({ execution: { network: 'egress' } });
    await flushPromises();

    expect(view.text()).toContain('This position opens the network');
  });
});
