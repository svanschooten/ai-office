import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';

const api = vi.hoisted(() => ({ postProjects: vi.fn(), deleteUploadsById: vi.fn(), getUploadsModels: vi.fn() }));
vi.mock('@/api/client', () => ({ describeError: String, api, may: () => true }));

/** The uploads asked for, to answer as the office would. */
const sent: Request[] = [];
class Request {
  upload: { onprogress?: (event: ProgressEvent) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  status = 0;
  responseText = '';
  url = '';
  headers: Record<string, string> = {};
  aborted = false;
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send() {
    sent.push(this);
  }
  abort() {
    this.aborted = true;
  }
  answer(status: number, body: object) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload!();
  }
  keep(id: string, name: string, warnings: string[] = []) {
    this.answer(201, { id, name, type: 'text/plain', bytes: 1, createdAt: '', warnings });
  }
}

const { default: AttachFiles } = await import('@/components/files/AttachFiles.vue');
const { forgetTrays, holding, idsOf, trayOf } = await import('@/lib/attachments');

/** The component in a form, as it is used. */
function show() {
  const tray = trayOf('test');
  const view = mount(
    defineComponent(() => () => h('form', [h('textarea'), h(AttachFiles, { tray, sent: { for: 'job', position: 'coder' } })])),
    { global: { plugins: [VueQueryPlugin] }, attachTo: document.body }
  );
  return { view, tray };
}
const file = (name: string, type = 'text/plain', bytes = 1) => new File([new Uint8Array(bytes)], name, { type });
async function choose(view: ReturnType<typeof show>['view'], ...files: File[]) {
  const input = view.get<HTMLInputElement>('input[data-pick=files]');
  Object.defineProperty(input.element, 'files', { value: files, configurable: true });
  await input.trigger('change');
  await flushPromises();
}
const row = (view: ReturnType<typeof show>['view'], name: string) => view.findAll('li').find(li => li.get('b').text() === name)!;
const button = (view: ReturnType<typeof show>['view'], text: string) => view.findAll('button').find(b => b.text().startsWith(text));

beforeEach(() => {
  forgetTrays();
  sent.length = 0;
  vi.stubGlobal('XMLHttpRequest', Request);
  api.deleteUploadsById.mockReset().mockResolvedValue({});
  api.getUploadsModels.mockReset().mockResolvedValue({ items: [{ who: 'The worker', model: 'small on lm', sees: false }] });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('sends each file by itself, and holds the send until all are in', async () => {
  const { view, tray } = show();
  expect(api.getUploadsModels).not.toHaveBeenCalled();
  await choose(view, file('a.txt'), file('b.txt'));
  expect(sent.map(r => r.url)).toEqual([
    '/api/v1/uploads?name=a.txt&for=job&position=coder',
    '/api/v1/uploads?name=b.txt&for=job&position=coder',
  ]);
  expect(sent[0]!.headers['x-requested-with']).toBeDefined();
  expect(holding(tray)).toBe(true);
  sent[0]!.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 2 } as ProgressEvent);
  await flushPromises();
  expect(row(view, 'a.txt').text()).toContain('Uploading, 50%');
  sent[0]!.keep('1', 'a.txt');
  sent[1]!.keep('2', 'b.txt');
  await flushPromises();
  expect(holding(tray)).toBe(false);
  expect(idsOf(tray)).toEqual(['1', '2']);
  expect(view.get('[role=status]').text()).toBe('2 of 2 files ready to send');
});

it("shows the office's refusal by its file, in its own words, and keeps the others", async () => {
  const { view, tray } = show();
  await choose(view, file('a.txt'), file('b.pdf'), file('big.txt', 'text/plain', 10 * 1024 * 1024 + 1));
  expect(sent).toHaveLength(2);
  sent[0]!.keep('1', 'a.txt');
  sent[1]!.answer(400, { error: { code: 'validation_error', message: "Validation failed for field 'file': is not a picture, nor text" } });
  await flushPromises();
  expect(row(view, 'b.pdf').get('[role=alert]').text()).toBe('b.pdf is not a picture, nor text');
  expect(row(view, 'big.txt').text()).toContain('big.txt is larger than 10 MB');
  expect(row(view, 'b.pdf').text()).not.toContain('Try again');
  expect(row(view, 'a.txt').text()).toContain('Ready');
  expect(holding(tray)).toBe(true);
  await row(view, 'b.pdf').get('[aria-label="Remove b.pdf"]').trigger('click');
  await row(view, 'big.txt').get('[aria-label="Remove big.txt"]').trigger('click');
  expect(holding(tray)).toBe(false);
  expect(api.deleteUploadsById).not.toHaveBeenCalled();
});

it('tries a failed one again, and deletes a taken off one at the office', async () => {
  const { view, tray } = show();
  await choose(view, file('a.txt'));
  sent[0]!.onerror!();
  await flushPromises();
  await button(view, 'Try again')!.trigger('click');
  sent[1]!.keep('9', 'a.txt');
  await flushPromises();
  await view.get('[aria-label="Remove a.txt"]').trigger('click');
  expect(api.deleteUploadsById).toHaveBeenCalledWith('9');
  expect(tray.items).toEqual([]);
});

it('stops one that is taken off on its way, and deletes one the office has already', async () => {
  const { view } = show();
  await choose(view, file('a.txt'), file('b.txt'));
  await view.get('[aria-label="Remove a.txt"]').trigger('click');
  expect(sent[0]!.aborted).toBe(true);
  // All of it was sent: the answer still names it
  sent[1]!.upload.onprogress!({ lengthComputable: true, loaded: 1, total: 1 } as ProgressEvent);
  await view.get('[aria-label="Remove b.txt"]').trigger('click');
  expect(sent[1]!.aborted).toBe(false);
  sent[1]!.keep('2', 'b.txt');
  expect(api.deleteUploadsById).toHaveBeenCalledWith('2');
});

it('says who gets them, that a model cannot see a picture, and that there is no backup', async () => {
  const { view } = show();
  await choose(view, file('p.png', 'image/png'));
  sent[0]!.keep('1', 'p.png', ["The worker (small on lm) can't see images, so doesn't see p.png."]);
  await flushPromises();
  expect(api.getUploadsModels).toHaveBeenCalledWith({ for: 'job', position: 'coder' }, expect.anything());
  expect(view.text()).toContain('Goes to: The worker (small on lm).');
  expect(view.text()).toContain("The worker (small on lm) can't see images, so won't see the picture.");
  expect(view.text()).toContain('Your photo keeps its size, the place is taken out, and models look at a smaller copy of a large one.');
  expect(view.text()).toContain('Files are in no backup.');
  // Said once
  expect(view.text()).not.toContain("doesn't see p.png");
});

it('takes a file dropped on the form and a picture pasted into it', async () => {
  const { view, tray } = show();
  const drop = Object.assign(new Event('drop', { cancelable: true }), { dataTransfer: { types: ['Files'], files: [file('dropped.txt')] } });
  view.get('form').element.dispatchEvent(drop);
  const paste = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: { files: [file('image.png', 'image/png')] } });
  view.get('textarea').element.dispatchEvent(paste);
  expect(drop.defaultPrevented).toBe(true);
  expect(paste.defaultPrevented).toBe(true);
  expect(tray.items.map(i => i.name)).toEqual(['dropped.txt', 'image.png']);
  // Pasted text stays text
  const text = Object.assign(new Event('paste', { bubbles: true, cancelable: true }), { clipboardData: { files: [] } });
  view.get('textarea').element.dispatchEvent(text);
  expect(text.defaultPrevented).toBe(false);
});

it('takes ten files at most', async () => {
  const { view, tray } = show();
  await choose(view, ...Array.from({ length: 12 }, (_, i) => file(`${i}.txt`)));
  expect(tray.items).toHaveLength(10);
  expect(view.text()).toContain('At most 10 files go at a time');
});

it('sends a new project with its files, once, and only when they are in', async () => {
  const { default: NewProjectForm } = await import('@/components/NewProjectForm.vue');
  const { newProject, forgetNewProject } = await import('@/lib/drafts');
  forgetNewProject();
  api.postProjects.mockReset().mockResolvedValue({ projectId: 'p1' });
  Object.assign(newProject, { description: 'A site', rootDirectory: '/sites/a' });
  const view = mount(NewProjectForm, { global: { plugins: [VueQueryPlugin], stubs: ['FolderField', 'NewProjectCheckpoints', 'WithoutMemory', 'TextRuleField', 'OutsideFields'] } });
  await choose(view, file('a.txt'));
  await view.get('form').trigger('submit');
  await flushPromises();
  expect(api.postProjects).not.toHaveBeenCalled();
  expect(view.get('button[type=submit]').attributes('disabled')).toBeDefined();
  sent[0]!.keep('1', 'a.txt');
  await flushPromises();
  await view.get('form').trigger('submit');
  await flushPromises();
  expect(api.postProjects).toHaveBeenCalledWith({ description: 'A site', rootDirectory: '/sites/a', files: ['1'] });
  expect(trayOf('project').items).toEqual([]);
});
