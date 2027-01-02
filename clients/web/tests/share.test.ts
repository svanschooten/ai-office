/** The page that asks what shared files are for: nothing goes to the office before the choice. */
import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';

const api = vi.hoisted(() => ({ deleteUploadsById: vi.fn(), getUploadsModels: vi.fn() }));
vi.mock('@/api/client', () => ({ describeError: String, api, may: () => true }));
const push = vi.fn();
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }));
const inbox = ref([{ id: 'i1', type: 'message', projectId: 'p1', text: 'Which <img src=x> one?', senderId: 'w1', senderName: 'Riley' }]);
vi.mock('@/api/queries', () => ({
  useInbox: () => ({ data: inbox, error: ref(null) }),
  useProjects: () => ({
    data: ref([
      { id: 'p1', name: 'Atlas', status: 'executing' },
      { id: 'p2', name: 'Done', status: 'completed' },
    ]),
    error: ref(null),
  }),
}));

const { default: ShareView } = await import('@/views/ShareView.vue');
const { forgetShare, share, takeShare } = await import('@/lib/share');
const { forgetDrafts } = await import('@/lib/drafts');
const { trayOf } = await import('@/lib/attachments');

const uploads: string[] = [];
class Request {
  upload = {};
  onload?: () => void;
  status = 201;
  responseText = '';
  open(_method: string, url: string) {
    uploads.push(url);
  }
  setRequestHeader() {}
  send() {
    this.responseText = JSON.stringify({ id: `f${uploads.length}`, name: 'a', warnings: [] });
    queueMicrotask(() => this.onload?.());
  }
  abort() {}
}

const global = { plugins: [VueQueryPlugin], stubs: ['RouterLink', 'NewJobForm', 'NewProjectForm', 'InboxMessage', 'ProjectMessages', 'ChangeForm'] };
const name = '<img src=x onerror=alert(1)>.png';
const open = () => {
  Object.assign(share, { state: 'here', files: [new File(['x'], name, { type: 'image/png' }), new File(['y'], 'b.txt', { type: 'text/plain' })] });
  return mount(ShareView, { global });
};
const button = (view: ReturnType<typeof open>, text: string) => view.findAll('button').find(b => b.text() === text)!;
async function choose(view: ReturnType<typeof open>, value: string) {
  await view.get(`input[value="${value}"]`).setValue();
  await view.get('form').trigger('submit');
  await flushPromises();
}

beforeEach(() => {
  uploads.length = 0;
  forgetDrafts();
  vi.stubGlobal('XMLHttpRequest', Request);
  api.deleteUploadsById.mockReset().mockResolvedValue({});
});
afterEach(() => vi.unstubAllGlobals());

it('shows names as text, and gives the office nothing before a choice', async () => {
  const view = open();
  await flushPromises();
  expect(view.text()).toContain(name);
  expect(view.find('img[src="x"]').exists()).toBe(false);
  expect(view.findAll('input[type=radio]').map(r => r.attributes('value'))).toEqual(['job', 'project', 'answer i1', 'message', 'change']);
  expect(button(view, 'Go on').attributes('disabled')).toBeDefined();
  expect(uploads).toEqual([]);
  view.unmount();
});

it('puts them in the chosen form, and takes them out again on another choice or leaving', async () => {
  for (const [choice, tray, as] of [
    ['job', 'job', 'for=job'],
    ['project', 'project', 'for=project'],
    ['answer i1', 'answer i1', 'for=answer&project=p1'],
    ['message', 'message p1', 'for=message&project=p1'],
    ['change', 'change p2', 'for=change&project=p2'],
  ] as const) {
    uploads.length = 0;
    const view = open();
    await choose(view, choice);
    expect(uploads).toHaveLength(2);
    expect(uploads[0]).toContain(as);
    expect(trayOf(tray).items).toHaveLength(2);
    await button(view, 'Choose something else').trigger('click');
    expect(trayOf(tray).items).toHaveLength(0);
    await choose(view, choice);
    view.unmount();
    expect(trayOf(tray).items).toHaveLength(0);
    expect(share.files).toEqual([]);
  }
  expect(api.deleteUploadsById).toHaveBeenCalled();
});

it('forgets them on cancel, and leaves what was in the tray already', async () => {
  trayOf('job').items.push({ key: 999, file: new File(['x'], 'own.txt'), name: 'own.txt', image: false, status: 'done', progress: 1, id: 'own', error: undefined, retry: false, warnings: [], thumb: undefined });
  const view = open();
  await choose(view, 'job');
  await button(view, 'Cancel').trigger('click');
  await flushPromises();
  expect(trayOf('job').items.map(i => i.name)).toEqual(['own.txt']);
  expect(push).toHaveBeenCalledWith('/inbox');
  expect(view.text()).toContain('Nothing was kept on this phone.');
  view.unmount();
});

it('takes them from the service worker, and drops an answer that comes after signing out', async () => {
  const ports: MessagePort[] = [];
  vi.stubGlobal('navigator', { serviceWorker: { controller: { postMessage: (_: unknown, [port]: MessagePort[]) => ports.push(port!) } } });
  const answer = async () => {
    ports.pop()!.postMessage({ files: [new File(['x'], 'a.txt')] });
    await new Promise(resolve => setTimeout(resolve, 20));
    await nextTick();
  };
  takeShare();
  await answer();
  expect(share.state).toBe('here');
  takeShare();
  forgetShare();
  await answer();
  expect(share).toMatchObject({ state: 'none', files: [] });
  // No service worker on this page: nothing to wait for
  vi.stubGlobal('navigator', {});
  takeShare();
  expect(share.state).toBe('none');
});
