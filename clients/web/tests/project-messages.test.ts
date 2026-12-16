import type { Message, Snapshot, Thread } from '@ai-office/contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const api = vi.hoisted(() => ({ postMessages: vi.fn() }));
vi.mock('@/api/client', () => ({ api, may: () => true, describeError: String }));
const thread = { threadId: 't', subject: 'Question', messages: 1, open: 0, lastAt: '2026-01-01' } as Thread;
const message = { id: 'q', seq: 1, from: 'worker:w1', to: 'ceo', intent: 'request', subject: 'Question', markdown: 'Port?', createdAt: '2026-01-01' } as Message;
vi.mock('@/api/queries', () => ({
  THREAD_CAP: 500,
  useSnapshot: () => ({ data: ref({ workers: [] } as unknown as Snapshot), error: ref(null) }),
  useThreads: () => ({ data: ref([thread]), error: ref(null) }),
  useThread: () => ({ data: ref([message]), error: ref(null) }),
}));
const { default: ProjectMessages } = await import('@/components/project/ProjectMessages.vue');
const { forgetDrafts } = await import('@/lib/drafts');

describe('writing from the project messages', () => {
  beforeEach(() => {
    forgetDrafts();
    api.postMessages.mockReset().mockResolvedValue({ id: 'm', threadId: 't' });
  });

  it.each([
    ['CEO', { to: 'ceo', intent: 'request' }, true],
    ['Project manager', { to: 'pm:p1', intent: 'inform' }, false],
  ])('to the %s', async (name, sent, costs) => {
    const view = mount(ProjectMessages, { props: { projectId: 'p1' }, global: { plugins: [VueQueryPlugin] } });
    await view.findAll('.segmented button').find(b => b.text() === name)!.trigger('click');
    expect(view.get('.hint').text().includes('costs tokens')).toBe(costs);
    await view.get('textarea').setValue('How is it going?');
    await view.get('form').trigger('submit');
    await flushPromises();
    expect(api.postMessages).toHaveBeenCalledWith(expect.objectContaining({ ...sent, projectId: 'p1', replyTo: 'q' }));
    view.unmount();
  });
});
