import type { Lesson, LessonProposal } from '@ai-office/contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';

const lesson = (id: string, text: string, more: Partial<Lesson> = {}): Lesson => ({
  id,
  position: 'coder',
  text,
  level: 'user',
  file: 'lessons.md',
  used: true,
  ...more,
});
const proposal = (more: Partial<LessonProposal> = {}): LessonProposal => ({
  id: 'x1',
  projectId: 'p1',
  position: 'coder',
  text: 'Sort a copy.',
  taskId: 'T1',
  review: 'It changes the list.',
  status: 'proposed',
  createdAt: '2026-12-22T12:00:00.000Z',
  updatedAt: '2026-12-22T12:00:00.000Z',
  ...more,
});

let lessons: Lesson[];
let proposals: LessonProposal[];
let scopes: string[];
const api = {
  getProjects: vi.fn(async () => ({ items: [{ id: 'p1', name: 'Shop' }] })),
  getPositions: vi.fn(async () => ({ items: [{ id: 'coder' }, { id: 'tester' }] })),
  getLessons: vi.fn(async ({ project }: { project?: string }) => ({
    items: lessons.filter(l => l.level === 'user' || project === 'p1'),
    maxPerPosition: 2,
  })),
  getLessonsProposals: vi.fn(async () => ({ items: proposals })),
  postLessonsProposalsByIdApprove: vi.fn(async () => {
    proposals = [];
    return lesson('new', 'Written');
  }),
  postLessonsProposalsByIdReject: vi.fn(async () => {
    proposals = [];
    return proposal({ status: 'rejected' });
  }),
  postLessons: vi.fn(async () => lesson('new', 'Written')),
  patchLessonsById: vi.fn(async () => lesson('new', 'Written')),
  deleteLessonsById: vi.fn(async () => lesson('a', 'Gone')),
};
vi.mock('@/api/client', () => ({
  api,
  may: (scope: string) => scopes.includes(scope),
  describeError: (error: unknown) => String(error),
}));
const { default: LessonsView } = await import('@/views/LessonsView.vue');

let unmount = () => {};
async function open(address = '/lessons') {
  const page = { template: '<i />' };
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:rest(.*)', component: page }] });
  await router.push(address);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = mount(LessonsView, {
    global: { plugins: [router, [VueQueryPlugin, { queryClient }]] },
    attachTo: document.body,
  });
  unmount = () => view.unmount();
  await flushPromises();
  const button = (label: string) => view.findAll('button').find(b => b.text() === label)!;
  return { view, button };
}
/** In the dialog, which is outside the page's own element. */
const inDialog = <T extends Element>(selector: string) => document.querySelector<T>(`.dialog ${selector}`)!;
async function save(text: string) {
  const area = inDialog<HTMLTextAreaElement>('textarea');
  area.value = text;
  area.dispatchEvent(new Event('input'));
  await flushPromises();
  inDialog('form').dispatchEvent(new Event('submit'));
  await flushPromises();
}

beforeEach(() => {
  vi.clearAllMocks();
  lessons = [];
  proposals = [];
  scopes = ['read', 'approve'];
});
afterEach(() => unmount());

describe('a proposal', () => {
  it('shows the review it comes from, and is approved as it was drafted', async () => {
    proposals = [proposal()];
    const { view, button } = await open();
    expect(view.get('.proposal').text()).toContain('It changes the list.');
    expect(view.get('.proposal').text()).toContain('Shop');
    await view.get('.proposal form').trigger('submit');
    await flushPromises();
    expect(api.postLessonsProposalsByIdApprove).toHaveBeenCalledWith('x1', { replaces: [], level: 'user' });
    expect(view.find('.proposal').exists()).toBe(false);
    expect(button('Reject')).toBeUndefined();
  });

  it("takes the user's text, project and place", async () => {
    lessons = [lesson('a', 'Office'), lesson('b', 'Own', { level: 'project' }), lesson('c', 'Other', { position: 'tester' })];
    proposals = [proposal()];
    const { view } = await open();
    const [level, instead] = view.findAll<HTMLSelectElement>('.proposal select');
    expect(instead!.findAll('option').map(o => o.element.value)).toEqual(['', 'a']);
    await instead!.setValue('a');
    // Another list: the lesson picked is not in it
    await level!.setValue('project');
    await flushPromises();
    expect(instead!.element.value).toBe('');
    await instead!.setValue('b');
    await view.get('.proposal textarea').setValue('Mine.\n');
    await view.get('.proposal form').trigger('submit');
    expect(api.postLessonsProposalsByIdApprove).toHaveBeenCalledWith('x1', {
      text: 'Mine.',
      replaces: ['b'],
      level: 'project',
    });
  });

  it('that changes a lesson takes its place, or says that it is gone', async () => {
    lessons = [lesson('b', 'Old', { level: 'project' })];
    proposals = [proposal({ replaces: { id: 'b', text: 'Old' } })];
    let { view } = await open();
    const chosen = () => view.findAll<HTMLSelectElement>('.proposal select').map(s => s.element.value);
    expect(chosen()).toEqual(['project', 'b']);
    unmount();
    lessons = [];
    ({ view } = await open());
    expect(chosen()).toEqual(['user', '']);
    expect(view.get('.proposal').text()).toContain('edited or removed since');
  });

  it('stays, with the reason, when it can not be written', async () => {
    proposals = [proposal()];
    api.postLessonsProposalsByIdApprove.mockRejectedValueOnce(new Error('The list is full'));
    const { view, button } = await open();
    await view.get('.proposal form').trigger('submit');
    await flushPromises();
    expect(view.get('.proposal [role=alert]').text()).toContain('The list is full');
    await button('Reject').trigger('click');
    await flushPromises();
    expect(api.postLessonsProposalsByIdReject).toHaveBeenCalledWith('x1');
    expect(view.find('.proposal').exists()).toBe(false);
  });
});

describe('the lessons', () => {
  it('are by position, and say which are not used', async () => {
    lessons = [lesson('t', 'Test it', { position: 'tester' }), lesson('a', 'A'), lesson('b', 'B', { used: false })];
    const { view } = await open();
    expect(view.findAll('section h2').map(h => h.text())).toEqual(['coder', 'tester']);
    expect(view.get('section').text()).toContain('1 of at most 2');
    expect(view.findAll('.lesson').map(l => l.text().includes('Not used'))).toEqual([false, true, false]);
  });

  it('can only be read without the scope', async () => {
    scopes = ['read'];
    lessons = [lesson('a', 'A')];
    proposals = [proposal()];
    const { view } = await open();
    expect(view.text()).toContain('Sort a copy.');
    expect(view.findAll('button, input, textarea')).toEqual([]);
  });

  it('are added for the project shown', async () => {
    const { button } = await open('/lessons?project=p1');
    await button('Add a lesson').trigger('click');
    await flushPromises();
    const position = inDialog<HTMLSelectElement>('select');
    position.value = 'tester';
    position.dispatchEvent(new Event('change'));
    await save('Test\n it.');
    expect(api.postLessons).toHaveBeenCalledWith(
      { position: 'tester', text: 'Test it.', replaces: [] },
      { project: 'p1' }
    );
    expect(document.querySelector('.dialog')).toBeNull();
  });

  it('are edited, and refused when too long', async () => {
    lessons = [lesson('a', 'A')];
    const { button } = await open();
    await button('Edit').trigger('click');
    await flushPromises();
    expect(inDialog<HTMLTextAreaElement>('textarea').value).toBe('A');
    const area = inDialog<HTMLTextAreaElement>('textarea');
    area.value = 'x'.repeat(301);
    area.dispatchEvent(new Event('input'));
    await flushPromises();
    expect(inDialog<HTMLButtonElement>('[type=submit]').disabled).toBe(true);
    await save('B');
    expect(api.patchLessonsById).toHaveBeenCalledWith('a', { text: 'B' }, { project: undefined });
  });

  it('are made one, when they are in one list', async () => {
    lessons = [lesson('a', 'A'), lesson('b', 'B'), lesson('c', 'C', { level: 'project' })];
    const { view, button } = await open('/lessons?project=p1');
    const boxes = view.findAll('.lesson input');
    await boxes[0]!.trigger('change');
    await boxes[2]!.trigger('change');
    expect(button('Make one of them').attributes('disabled')).toBeDefined();
    await boxes[2]!.trigger('change');
    await boxes[1]!.trigger('change');
    await button('Make one of them').trigger('click');
    await flushPromises();
    await save('Both.');
    // The office's, also while a project is shown
    expect(api.postLessons).toHaveBeenCalledWith(
      { position: 'coder', text: 'Both.', replaces: ['a', 'b'] },
      { project: undefined }
    );
    expect(view.find('.picked').exists()).toBe(false);
  });

  it('are removed only once that is confirmed', async () => {
    lessons = [lesson('a', 'A')];
    const { button } = await open();
    await button('Remove').trigger('click');
    await flushPromises();
    expect(api.deleteLessonsById).not.toHaveBeenCalled();
    inDialog('form').dispatchEvent(new Event('submit'));
    await flushPromises();
    expect(api.deleteLessonsById).toHaveBeenCalledWith('a', { project: undefined });
  });
});
