import { ApiRequestError } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';

const history = vi.hoisted(() => vi.fn());
vi.mock('@/api/client', () => ({ api: { getWorkersByIdHistory: history } }));
const { useHistory } = await import('@/api/queries');

it('reads the last entries from a daemon that only pages from the start', async () => {
  history.mockImplementation((_id: string, query: { last?: number; cursor?: string }) => {
    if (query.last !== undefined) return Promise.reject(new ApiRequestError('Unrecognized key: last', 400, 'validation_error'));
    return Promise.resolve(query.cursor === undefined ? { items: [...Array.from({ length: 1200 }, String), 'b'], nextCursor: 'n' } : { items: ['c'] });
  });
  let data: ReturnType<typeof useHistory>['data'] | undefined;
  const view = mount(
    defineComponent({ setup: () => ((data = useHistory('w1', 2).data), () => h('i')) }),
    { global: { plugins: [VueQueryPlugin] } }
  );
  await flushPromises();
  await vi.waitFor(() => expect(data!.value).toEqual(['b', 'c']));
  view.unmount();
});
