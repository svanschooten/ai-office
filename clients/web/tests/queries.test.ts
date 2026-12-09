import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { useInbox, useStatus } from '@/api/queries';

type Options = { signal?: AbortSignal };

const api = vi.hoisted(() => ({
  getOfficeStatus: vi.fn<(options: Options) => Promise<object>>(
    async () => ({})
  ),
  getInbox: vi.fn<(query: object, options: Options) => Promise<object>>(
    async () => ({ items: [] })
  ),
}));

vi.mock('@/api/client', () => ({ api }));

/** Runs `use` inside a component with a fresh query client. */
async function run(use: () => { isFetched: { value: boolean } }) {
  let query: { isFetched: { value: boolean } } | undefined;
  const wrapper = mount(
    defineComponent({
      setup() {
        query = use();
        return () => h('div');
      },
    }),
    {
      global: {
        plugins: [
          [
            VueQueryPlugin,
            {
              queryClient: new QueryClient({
                defaultOptions: { queries: { retry: false } },
              }),
            },
          ],
        ],
      },
    }
  );
  await vi.waitFor(() => expect(query!.isFetched.value).toBe(true));
  return wrapper;
}

describe('queries', () => {
  it("pass the query's signal, so a query no one needs is cancelled", async () => {
    await run(useStatus);
    await run(useInbox);
    expect(api.getOfficeStatus.mock.calls[0]![0].signal).toBeInstanceOf(
      AbortSignal
    );
    expect(api.getInbox.mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal);
  });
});
