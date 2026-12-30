import { ApiRequestError, type FileText, type FolderListing, type SavePoint } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { diffLines, size, trail, visible } from '@/lib/files';

const api = vi.hoisted(() => ({
  getProjectsByIdSavePoints: vi.fn(),
  getProjectsByIdChanges: vi.fn(),
  getProjectsByIdChangesDownload: vi.fn(),
  getProjectsByIdFiles: vi.fn(),
  getProjectsByIdFilesText: vi.fn(),
  getProjectsByIdFilesDownload: vi.fn(),
  getDesktop: vi.fn(),
  getProjectsById: vi.fn(),
  patchProjectsById: vi.fn(),
  getProjectsByIdCommits: vi.fn(),
  getProjectsByIdCommitsPush: vi.fn(),
  postProjectsByIdCommitsPreview: vi.fn(),
  postProjectsByIdCommits: vi.fn(),
  postProjectsByIdCommitsByCommitPush: vi.fn(),
  patchAuthSession: vi.fn(),
  postProjectsByIdFilesShow: vi.fn(),
  postProjectsByIdFilesEdit: vi.fn(),
  postProjectsByIdChangesEdit: vi.fn(),
}));
let admin = true;
vi.mock('@/api/client', () => ({ api, may: () => admin, describeError: (e: unknown) => String(e) }));

const { default: ProjectFiles } = await import('@/components/project/ProjectFiles.vue');

const point = (id: string, more: Partial<SavePoint> = {}): SavePoint =>
  ({ id, projectId: 'p1', createdAt: '2026-01-01T10:00:00Z', reason: 'task', taskId: `task-${id}`, files: 2, leftOut: [], leftOutCount: 0, ...more }) as SavePoint;

const PATCH = 'diff --git a/app.js b/app.js\n--- a/app.js\n+++ b/app.js\n@@ -1,2 +1,2 @@\n-old\n+<b>new</b>\n same\n';
const CHANGES = {
  from: 'S1',
  files: [
    { path: 'app.js', change: 'changed', added: 1, removed: 1 },
    { path: 'gone.txt', change: 'removed', added: 0, removed: 4 },
    { path: 'logo.png', change: 'added' },
  ],
  count: 5,
  added: 1,
  removed: 5,
};
const LISTING: FolderListing = {
  folder: '',
  entries: [
    { path: 'src', type: 'folder' },
    { path: 'a.txt', type: 'file', size: 2048 },
  ],
  count: 2,
  leftOut: [{ path: '.env', why: 'secret' }],
};

const saved: { name: string; blob: Blob }[] = [];
let last: Blob;
vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (blob: Blob) => ((last = blob), 'blob:x'), revokeObjectURL: vi.fn() }));
vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
  saved.push({ name: this.download, blob: last });
});

async function open() {
  const view = mount(ProjectFiles, { props: { projectId: 'p1' }, global: { plugins: [[VueQueryPlugin, { queryClientConfig: { defaultOptions: { queries: { retry: false } } } }]] } });
  await flushPromises();
  const press = async (text: string) => {
    await view.findAll('button').find(b => b.text().includes(text))!.trigger('click');
    await flushPromises();
  };
  return { view, press };
}

enableAutoUnmount(afterEach);
beforeEach(() => {
  saved.length = 0;
  admin = true;
  Object.values(api).forEach(f => f.mockReset());
  api.getProjectsByIdSavePoints.mockResolvedValue({ items: [point('S1', { reason: 'start' }), point('S2'), point('S3')] });
  api.getProjectsByIdChanges.mockImplementation((_id: string, query: { file?: string }) =>
    Promise.resolve(query.file === undefined ? CHANGES : { ...CHANGES, patch: PATCH })
  );
  api.getProjectsByIdFiles.mockResolvedValue(LISTING);
  api.getDesktop.mockResolvedValue({ available: false, editors: [], here: false });
});

const PREVIEW = {
  branch: 'ai-office/site',
  isNew: true,
  onto: '1234567890abcdef',
  author: 'Ada <ada@example.com>',
  message: 'Site\n\nOffice-Project: Site',
  files: [
    { path: 'app.js', change: 'changed' },
    { path: 'mine.txt', change: 'changed', yours: true },
  ],
  count: 2,
  leftOut: [{ path: '.env', why: 'secret' }],
  hooks: true,
  working: false,
  version: 'v-all',
};
const COMMIT = { id: 'C1', projectId: 'p1', commit: 'abcdef1234567890', branch: 'ai-office/site', title: 'Site', files: 1, createdAt: '2026-01-01T10:00:00Z' };

describe("putting it in the user's own git", () => {
  const conflict = (message: string) => new ApiRequestError(message, 409, 'conflict');
  beforeEach(() => {
    api.getProjectsById.mockResolvedValue({ id: 'p1', status: 'completed' });
    api.getProjectsByIdCommits.mockResolvedValue({ items: [] });
    api.postProjectsByIdCommitsPreview.mockImplementation((_id: string, { files }: { files?: string[] }) =>
      Promise.resolve(files === undefined ? PREVIEW : { ...PREVIEW, files: [], count: files.length, version: `v-${files.join()}` })
    );
  });

  it('shows what a commit would be, and makes the one that is on the screen', async () => {
    const { view, press } = await open();
    await press('Your own git');
    const text = view.text();
    for (const says of ['a new branch ai-office/site', 'has work of yours', 'mine.txt', '.env (can hold keys)', 'runs none of them', 'Ada <ada@example.com>']) {
      expect(text).toContain(says);
    }
    expect(view.find('textarea').element.value).toBe(PREVIEW.message);

    await view.findAll('.line input')[1]!.setValue(false);
    await flushPromises();
    expect(view.text()).toContain('Commit 1 file');
    await view.find('textarea').setValue('My words');
    await view.find('form').trigger('submit');
    await flushPromises();
    expect(api.postProjectsByIdCommits).toHaveBeenCalledWith('p1', {
      branch: 'ai-office/site',
      version: 'v-app.js',
      message: 'My words',
      files: ['app.js'],
    });
  });

  it('says why there is nothing to commit, and turns the sign-off off', async () => {
    const { view, press } = await open();
    await press('Your own git');
    await view.find('form input[type=checkbox]').setValue(false);
    await flushPromises();
    expect(api.patchProjectsById).toHaveBeenCalledWith('p1', { withoutSignOff: true });
    api.postProjectsByIdCommitsPreview.mockRejectedValue(conflict('There is nothing to commit'));
    await press('Look again');
    expect(view.find('.empty').text()).toBe('There is nothing to commit');
    expect(view.find('form').exists()).toBe(false);
  });

  it('pushes the last commit of a branch, once the address was agreed to', async () => {
    api.getProjectsByIdCommits.mockResolvedValue({ items: [COMMIT, { ...COMMIT, id: 'C2', title: 'More' }] });
    api.getProjectsByIdCommitsPush.mockResolvedValue({ commit: COMMIT, remotes: [{ name: 'fork', url: 'fork-url', along: { count: 0, commits: [] } }, { name: 'origin', url: 'origin-url', along: { count: 3, commits: [{ commit: '99', title: 'My secret plan' }] } }] });
    const { view, press } = await open();
    await press('Your own git');
    expect(view.findAll('button').filter(b => b.text() === 'Push')).toHaveLength(1);
    await press('Push');
    const dialog = document.querySelector('[role=dialog]')!;
    expect(dialog.textContent).toContain('origin-url');
    expect(dialog.textContent).toContain('can’t be taken back');
    for (const says of ['3 commits of your own go along', 'My secret plan', 'and 2 more']) expect(dialog.textContent).toContain(says);
    const where = dialog.querySelector('select')!;
    where.value = 'fork';
    where.dispatchEvent(new Event('change'));
    await flushPromises();
    expect(dialog.textContent).toContain('fork-url');
    expect(dialog.textContent).not.toContain('go along');
    where.value = 'origin';
    where.dispatchEvent(new Event('change'));
    await flushPromises();
    expect(api.postProjectsByIdCommitsByCommitPush).not.toHaveBeenCalled();
    dialog.querySelector('form')!.dispatchEvent(new Event('submit'));
    await flushPromises();
    expect(api.postProjectsByIdCommitsByCommitPush).toHaveBeenCalledWith('p1', 'C2', { remote: 'origin', url: 'origin-url' });
  });

  it('only shows it to who may not commit', async () => {
    admin = false;
    const { view, press } = await open();
    await press('Your own git');
    expect(view.find('form button[type=submit]').attributes('disabled')).toBeDefined();
  });
});

describe('what changed in a project', () => {
  it('compares with the start, and shows the lines of a file that is opened', async () => {
    const { view, press } = await open();
    expect(api.getProjectsByIdChanges.mock.calls.map(c => c[1])).toEqual([{ from: 'S1' }]);
    expect(view.text()).toContain('5 files');
    expect(view.text()).toContain('And 2 more');
    await press('app.js');
    expect(api.getProjectsByIdChanges.mock.lastCall![1]).toEqual({ from: 'S1', file: 'app.js', patch: 'true' });
    expect(view.findAll('.diff span').map(s => [s.classes()[0], s.text()])).toEqual([
      ['place', '@@ -1,2 +1,2 @@'],
      ['removed', '-old'],
      ['added', '+<b>new</b>'],
      ['same', 'same'],
    ]);
    // Text, never a part of the page
    expect(view.find('.diff b').exists()).toBe(false);
  });

  it('asks for no lines of a file that has none, and says when they are too many', async () => {
    const { view, press } = await open();
    await press('logo.png');
    expect(api.getProjectsByIdChanges).toHaveBeenCalledTimes(1);
    expect(view.text()).toContain('It isn’t text');
    api.getProjectsByIdChanges.mockResolvedValue({ ...CHANGES, patchTooLarge: true });
    await press('gone.txt');
    expect(view.text()).toContain('too long to show');
  });

  it('compares two save points, the second always the later one', async () => {
    const { view } = await open();
    const [from, to] = view.findAll('select');
    expect(to!.findAll('option').map(o => o.element.value)).toEqual(['', 'S2', 'S3']);
    await to!.setValue('S2');
    await flushPromises();
    expect(api.getProjectsByIdChanges.mock.lastCall![1]).toEqual({ from: 'S1', to: 'S2' });
    await from!.setValue('S2');
    await flushPromises();
    expect(to!.findAll('option').map(o => o.element.value)).toEqual(['', 'S3']);
    expect(api.getProjectsByIdChanges.mock.lastCall![1]).toEqual({ from: 'S2' });
  });

  it('downloads the patch, a file, and one that is gone as it was', async () => {
    api.getProjectsByIdChangesDownload.mockResolvedValue({ name: 'S1-now.patch', size: 2, content: btoa('\xff\x00') });
    api.getProjectsByIdFilesDownload.mockResolvedValue({ name: 'f.html', size: 1, content: btoa('x') });
    const { press } = await open();
    await press('as a patch');
    expect(api.getProjectsByIdChangesDownload).toHaveBeenCalledWith('p1', { from: 'S1' });
    expect(saved[0]!.name).toBe('S1-now.patch');
    expect([...new Uint8Array(await saved[0]!.blob.arrayBuffer())]).toEqual([255, 0]);
    await press('app.js');
    await press('Download the file');
    expect(api.getProjectsByIdFilesDownload).toHaveBeenLastCalledWith('p1', { path: 'app.js' });
    // Never a type that a browser would open
    expect(saved[1]!.blob.type).toBe('application/octet-stream');
    await press('gone.txt');
    await press('as it was');
    expect(api.getProjectsByIdFilesDownload).toHaveBeenLastCalledWith('p1', { path: 'gone.txt', at: 'S1' });
  });

  it('shows the signs in a name that can not be seen', async () => {
    const path = 'a\u202Etxt.exe';
    api.getProjectsByIdChanges.mockResolvedValue({ ...CHANGES, files: [{ path, change: 'added' }] });
    api.getProjectsByIdFiles.mockResolvedValue({ ...LISTING, entries: [{ path, type: 'file', size: 1 }] });
    const { view, press } = await open();
    expect(view.get('.changes .path').text()).toBe('a\uFFFDtxt.exe');
    await press('All files');
    expect(view.get('.browser .path').text()).toBe('a\uFFFDtxt.exe');
  });

  it('names what a changed .gitignore hides, and why a download failed', async () => {
    api.getProjectsByIdChanges.mockResolvedValue({
      ...CHANGES,
      ignored: { changed: ['.gitignore'], hidden: [{ path: 'dist/', files: 9 }], count: 9, atLeast: true },
    });
    api.getProjectsByIdChangesDownload.mockRejectedValue('The changes are too large');
    const { view, press } = await open();
    expect(view.get('.note').text()).toContain('at least 9 files');
    expect(view.get('.note').text()).toContain('dist/ (9 files)');
    await press('as a patch');
    expect(view.text()).toContain('The changes are too large');
  });
});

describe('all files of a project', () => {
  it('goes through folders and shows a file as text', async () => {
    const text: FileText = { path: 'src/a.html', size: 9, text: '<i>x\u202E</i>' };
    api.getProjectsByIdFilesText.mockResolvedValue(text);
    const { view, press } = await open();
    await press('All files');
    expect(view.text()).toContain('2.0 kB');
    expect(view.text()).toContain('.env (can hold keys)');
    api.getProjectsByIdFiles.mockResolvedValue({ ...LISTING, folder: 'src', entries: [{ path: 'src/a.html', type: 'file', size: 9 }], count: 1, leftOut: [] });
    await press('src/');
    expect(api.getProjectsByIdFiles.mock.lastCall![1]).toEqual({ folder: 'src' });
    await press('a.html');
    expect(api.getProjectsByIdFilesText.mock.lastCall![1]).toEqual({ path: 'src/a.html' });
    expect(view.get('.text').element.textContent).toBe('<i>x\uFFFD</i>');
    await press('src');
    expect(view.find('.text').exists()).toBe(false);
    await view.get('select').setValue('S2');
    await flushPromises();
    expect(api.getProjectsByIdFiles.mock.lastCall![1]).toEqual({ at: 'S2' });
  });

  it('downloads a file it does not show, but no link', async () => {
    api.getProjectsByIdFilesText.mockResolvedValue({ path: 'a.txt', size: 900000, why: 'large' });
    api.getProjectsByIdFilesDownload.mockResolvedValue({ name: 'a.txt', size: 1, content: btoa('x') });
    const { view, press } = await open();
    await press('All files');
    await press('a.txt');
    expect(view.text()).toContain('too long to show');
    await press('Download');
    expect(saved.map(s => s.name)).toEqual(['a.txt']);
    api.getProjectsByIdFilesText.mockResolvedValue({ path: 'b', size: 1, why: 'link' });
    api.getProjectsByIdFiles.mockResolvedValue({ ...LISTING, entries: [{ path: 'b', type: 'link' }] });
    await view.get('select').setValue('S1');
    await flushPromises();
    await press('b');
    expect(view.text()).toContain('It is a link');
    expect(view.findAll('button').some(b => b.text() === 'Download')).toBe(false);
  });

  it('is what shows before the first save point, and when none could be made', async () => {
    api.getProjectsByIdSavePoints.mockResolvedValue({ items: [] });
    const first = await open();
    expect(first.view.text()).toContain('a.txt');
    await first.press('What changed');
    expect(first.view.text()).toContain('when you approve the plan');
    expect(api.getProjectsByIdChanges).not.toHaveBeenCalled();
    api.getProjectsByIdSavePoints.mockResolvedValue({ items: [point('S1', { error: 'git is not installed' })] });
    const second = await open();
    await second.press('What changed');
    expect(second.view.text()).toContain('git is not installed');
  });
});

it('reads patches, sizes, folders and signs that can not be seen', () => {
  expect(diffLines('diff --git a/x b/x\nold mode 100644\nnew mode 100755\n')).toEqual([]);
  // A line that looks like the head of a file is a line
  expect(diffLines('--- a/x\n+++ b/x\n@@ -1 +1 @@\n--- a\n+++ b\n').map(l => l.kind)).toEqual(['place', 'removed', 'added']);
  expect([size(0), size(1023), size(1536), size(3 * 1024 * 1024)]).toEqual(['0 B', '1023 B', '1.5 kB', '3.0 MB']);
  expect(trail('a/b')).toEqual([{ name: 'a', path: 'a' }, { name: 'b', path: 'a/b' }]);
  expect(visible('a\r\n\tb\u001b[0m\u200b')).toBe('a\n\tb\uFFFD[0m\uFFFD');
});

describe('opening files on this computer', () => {
  const HERE = { available: true, here: true, editor: 'zed', editors: [{ id: 'vscode', name: 'Visual Studio Code' }, { id: 'zed', name: 'Zed' }] };
  const buttons = (view: Awaited<ReturnType<typeof open>>['view']) => view.findAll('button').map(b => b.text());
  beforeEach(() => {
    api.getDesktop.mockResolvedValue(HERE);
    api.postProjectsByIdFilesShow.mockResolvedValue({ program: 'file browser' });
    api.postProjectsByIdFilesEdit.mockResolvedValue({ program: 'Zed' });
    api.postProjectsByIdChangesEdit.mockResolvedValue({ program: 'Zed' });
    api.getProjectsByIdFilesText.mockResolvedValue({ path: 'a.txt', size: 2, text: 'hi' } as FileText);
  });

  it('opens the changes, and a file that is still there', async () => {
    const { view, press } = await open();
    await press('Open all in Zed');
    expect(api.postProjectsByIdChangesEdit).toHaveBeenCalledWith('p1', { from: 'S1' });
    expect(view.text()).toContain('Opened in Zed.');
    await press('app.js');
    await press('Open in Zed');
    expect(api.postProjectsByIdFilesEdit).toHaveBeenCalledWith('p1', { path: 'app.js' });
    await press('gone.txt');
    expect(buttons(view)).not.toContain('Open in Zed');
  });

  it('shows a folder and a file where they are, but not how they were', async () => {
    const { view, press } = await open();
    await press('All files');
    await press('Open the folder');
    expect(api.postProjectsByIdFilesShow).toHaveBeenLastCalledWith('p1', {});
    await press('src');
    await press('Show in its folder');
    expect(api.postProjectsByIdFilesShow).toHaveBeenLastCalledWith('p1', { path: 'src' });
    await press('a.txt');
    api.postProjectsByIdFilesEdit.mockRejectedValue('It leads outside the project');
    await press('Open in Zed');
    expect(view.text()).toContain('It leads outside the project');
    expect(view.text()).not.toContain('Opened in');
    await view.get('select').setValue('S2');
    await flushPromises();
    expect(buttons(view)).not.toContain('Open the folder');
  });

  it('says so when the editor in the settings is gone', async () => {
    api.getDesktop.mockResolvedValue({ ...HERE, editor: 'zed', editors: [HERE.editors[0]] });
    const { view, press } = await open();
    expect(buttons(view).join()).not.toContain('Open all in');
    expect(view.text()).toContain('zed, wasn’t found on this computer');
    await press('All files');
    // A folder needs no editor
    expect(view.text()).not.toContain('wasn’t found');
    api.getDesktop.mockResolvedValue({ ...HERE, editor: undefined, editors: [] });
    expect((await open()).view.text()).not.toContain('wasn’t found');
  });

  it('is offered to a browser that may be there, once it says so', async () => {
    api.getDesktop.mockResolvedValue({ ...HERE, here: false });
    api.patchAuthSession.mockResolvedValue({ success: true });
    const { view, press } = await open();
    expect(buttons(view)).not.toContain('Open all in Zed');
    await press('All files');
    expect(buttons(view)).not.toContain('Open the folder');
    await press('Open files on this computer');
    expect(document.querySelector('.dialog')!.textContent).toContain('SSH tunnel');
    expect(api.patchAuthSession).not.toHaveBeenCalled();
    api.getDesktop.mockResolvedValue(HERE);
    [...document.querySelectorAll<HTMLElement>('.dialog button')].find(b => b.textContent.trim() === 'Yes, I am')!.click();
    await flushPromises();
    expect(api.patchAuthSession).toHaveBeenCalledWith({ onComputer: true });
    expect(buttons(view)).toContain('Open the folder');
    expect(buttons(view)).not.toContain('Open files on this computer');
  });

  it('is not there without a desktop, or for a token that may not', async () => {
    const texts = async () => {
      const { view, press } = await open();
      await press('All files');
      return buttons(view).join();
    };
    api.getDesktop.mockResolvedValue({ available: false, why: 'In a container', editors: [], here: false });
    expect(await texts()).not.toMatch(/Open|Show/);
    admin = false;
    api.getDesktop.mockClear();
    expect(await texts()).not.toMatch(/Open|Show/);
    expect(api.getDesktop).not.toHaveBeenCalled();
  });
});
