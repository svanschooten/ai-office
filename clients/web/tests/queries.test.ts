import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import * as queries from '@/api/queries';

/** The signals the API was given, by method. */
const signals = vi.hoisted(() => new Map<string, AbortSignal>());

/**
 * Every method of the API answers only once its signal aborts, and then
 * with the signal's reason, as `fetch` does.
 */
const api = vi.hoisted(
  () =>
    new Proxy(
      {},
      {
        get:
          (_target, method: string) =>
          (...args: unknown[]) => {
            const { signal } = (args.at(-1) ?? {}) as { signal?: AbortSignal };
            if (signal === undefined) {
              return Promise.reject(new Error(`${method}: no signal`));
            }
            signals.set(method, signal);
            return new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => reject(signal.reason));
            });
          },
      }
    )
);

// The real module, with the API replaced
vi.mock('@/api/client', async importOriginal => ({
  ...(await importOriginal<typeof import('@/api/client')>()),
  api,
}));

/** Each query, as a view uses it, and the API method it reads. */
const cases: [string, () => unknown][] = [
  ['getOfficeStatus', () => queries.useStatus()],
  ['getOfficeSnapshot', () => queries.useSnapshot()],
  ['getInbox', () => queries.useInbox()],
  ['getProjects', () => queries.useProjects()],
  ['getProjectsById', () => queries.useProject('p')],
  ['getProjectsByIdPlan', () => queries.usePlan('p', true)],
  ['getProjectsByIdTeamProposal', () => queries.useProposal('p', true)],
  ['getProjectsByIdTasks', () => queries.useTasks('p')],
  ['getMessagesBoard', () => queries.useThreads('p')],
  ['getMessages', () => queries.useThread('p', 't')],
  ['getMessages', () => queries.useChat('w')],
  ['getWorkersByIdHistory', () => queries.useHistory('w', 20)],
  ['getStaffRequests', () => queries.usePendingStaff()],
  ['getPositions', () => queries.usePositions()],
  ['getUsage', () => queries.useUsage(undefined)],
  ['getBenchmarks', () => queries.useBenchmarks()],
];

/** Mounts a component that runs `use`, with a fresh query client. */
function mountWith(use: () => unknown) {
  return mount(
    defineComponent({
      setup() {
        use();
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
}

describe('queries', () => {
  it.each(cases)(
    '%s is cancelled once no view needs it',
    async (method, use) => {
      const wrapper = mountWith(use);
      await vi.waitFor(() => expect(signals.get(method)).toBeDefined());
      const signal = signals.get(method)!;
      expect(signal.aborted).toBe(false);
      wrapper.unmount();
      await vi.waitFor(() => expect(signal.aborted).toBe(true));
    }
  );
});
