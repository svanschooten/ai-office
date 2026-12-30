import type { MemoryFact, MemoryProposal, Project } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fact = (id: string, text: string): MemoryFact => ({ id, text, createdAt: '2026-12-30T12:00:00.000Z', updatedAt: '2026-12-30T12:00:00.000Z' });
const PROPOSAL: MemoryProposal = { id: 'P1', text: 'Prefers short answers.', said: 'Too long.\nKeep it short', projectId: 'p1', createdAt: '2026-12-30T12:00:00.000Z' };

let facts: MemoryFact[];
let proposals: MemoryProposal[];
let enabled: boolean;
let max: number;
let scopes: string[];
const api = {
  getProjects: vi.fn(async () => ({ items: [{ id: 'p1', name: 'Shop' }] })),
  getMemory: vi.fn(async () => ({ items: facts, max })),
  postMemory: vi.fn(async ({ text }: { text: string }) => {
    facts = [...facts, fact('M9', text)];
    return fact('M9', text);
  }),
  patchMemoryById: vi.fn(async (id: string, { text }: { text: string }) => {
    facts = facts.map(f => (f.id === id ? fact(id, text) : f));
    return fact(id, text);
  }),
  deleteMemoryById: vi.fn(async (id: string) => {
    facts = facts.filter(f => f.id !== id);
  }),
  getMemoryProposals: vi.fn(async () => ({ items: proposals, enabled })),
  postMemoryProposalsByIdApprove: vi.fn(async () => {
    proposals = [];
    return fact('M9', 'Written');
  }),
  postMemoryProposalsByIdReject: vi.fn(async () => {
    proposals = [];
  }),
  patchSettings: vi.fn(async ({ memory }: { memory: { propose: boolean } }) => {
    enabled = memory.propose;
  }),
  patchProjectsById: vi.fn(async () => ({})),
  postProjects: vi.fn(async () => ({ projectId: 'p2' })),
  postJobs: vi.fn(async () => ({ id: 'p3' })),
};
vi.mock('@/api/client', () => ({ api, may: (scope: string) => scopes.includes(scope), describeError: String }));
const { default: MemoryView } = await import('@/views/MemoryView.vue');
const { default: ProjectMemory } = await import('@/components/memory/ProjectMemory.vue');
const { asFact, fits } = await import('@/lib/memory');

type View = ReturnType<typeof mount>;
const plugins = () => [[VueQueryPlugin, { queryClient: new QueryClient({ defaultOptions: { queries: { retry: false } } }) }]] as never;
const stubs = { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } };
async function open() {
  const view = mount(MemoryView, { global: { plugins: plugins(), stubs }, attachTo: document.body });
  await flushPromises();
  return view;
}
const button = (view: View, name: string) => view.findAll('button').find(b => b.text() === name);
const press = async (view: View, name: string) => {
  await button(view, name)!.trigger('click');
  await flushPromises();
};
/** The form with the button. */
const submit = async (view: View, name: string) => {
  await view.findAll('form').find(f => f.findAll('button').some(b => b.text() === name))!.trigger('submit');
  await flushPromises();
};
const rows = (view: View) => view.findAll('.fact .text').map(r => r.text());

enableAutoUnmount(afterEach);
beforeEach(() => {
  document.body.innerHTML = '';
  facts = [fact('M1', 'I write British English'), fact('M2', 'I use pnpm')];
  proposals = [];
  enabled = false;
  max = 20;
  scopes = ['read', 'approve', 'admin'];
  Object.values(api).forEach(f => f.mockClear());
});

describe('the text of a fact', () => {
  it('is one line of at most 300 characters', () => {
    expect(asFact('  I use\n pnpm ')).toBe('I use pnpm');
    expect(fits(' \n')).toBe(false);
    expect(fits('x'.repeat(300))).toBe(true);
    expect(fits('x'.repeat(301))).toBe(false);
  });
});

describe('the Memory page', () => {
  it('lists the facts, adds one, and empties the field', async () => {
    const view = await open();
    expect(rows(view)).toEqual(['I write British English', 'I use pnpm']);
    expect(view.text()).toContain('2 of at most 20');
    const field = view.get<HTMLTextAreaElement>('textarea');
    await field.setValue('I live in\nUtrecht ');
    await submit(view, 'Remember');
    expect(api.postMemory).toHaveBeenCalledWith({ text: 'I live in Utrecht' });
    expect(rows(view)).toContain('I live in Utrecht');
    expect(field.element.value).toBe('');
  });

  it('keeps what was typed when it could not be added', async () => {
    api.postMemory.mockRejectedValueOnce(new Error('It is remembered already'));
    const view = await open();
    await view.get('textarea').setValue('I use pnpm');
    await submit(view, 'Remember');
    expect(view.get('[role=alert]').text()).toContain('remembered already');
    expect(view.get<HTMLTextAreaElement>('textarea').element.value).toBe('I use pnpm');
  });

  it('changes one, and asks before it forgets one', async () => {
    const view = await open();
    await press(view, 'Edit');
    await view.get('.fact textarea').setValue('I write American English');
    await submit(view, 'Save');
    expect(api.patchMemoryById).toHaveBeenCalledWith('M1', { text: 'I write American English' });
    expect(rows(view)).toEqual(['I write American English', 'I use pnpm']);

    await press(view, 'Remove');
    expect(api.deleteMemoryById).not.toHaveBeenCalled();
    [...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].find(b => b.textContent?.trim() === 'Remove')!.click();
    await flushPromises();
    expect(api.deleteMemoryById).toHaveBeenCalledWith('M1');
    expect(rows(view)).toEqual(['I use pnpm']);
  });

  it('offers no field when it is full', async () => {
    max = 2;
    const view = await open();
    expect(view.find('textarea').exists()).toBe(false);
    expect(view.text()).toContain('no room for more');
  });

  it('shows a suggestion with what was typed, and remembers it as it was corrected', async () => {
    proposals = [PROPOSAL];
    const view = await open();
    expect(view.get('.said').text()).toBe('Too long.\nKeep it short');
    expect(view.get('article a').attributes('href')).toBe('/projects/p1');
    await view.get('article textarea').setValue('Prefers answers of one paragraph.');
    await submit(view, "Don't remember");
    expect(api.postMemoryProposalsByIdApprove).toHaveBeenCalledWith('P1', { text: 'Prefers answers of one paragraph.' });
    expect(view.find('article').exists()).toBe(false);
  });

  it('approves one as it is, and turns one down', async () => {
    proposals = [PROPOSAL];
    let view = await open();
    await view.get('article form').trigger('submit');
    await flushPromises();
    expect(api.postMemoryProposalsByIdApprove).toHaveBeenCalledWith('P1', {});
    view.unmount();
    proposals = [PROPOSAL];
    view = await open();
    await press(view, "Don't remember");
    expect(api.postMemoryProposalsByIdReject).toHaveBeenCalledWith('P1');
  });

  it('turns suggestions on, which only an admin may', async () => {
    const view = await open();
    const box = view.get<HTMLInputElement>('input[type=checkbox]');
    expect(box.element.checked).toBe(false);
    await box.setValue(true);
    await flushPromises();
    expect(api.patchSettings).toHaveBeenCalledWith({ memory: { propose: true } });
    view.unmount();
    scopes = ['read'];
    const other = await open();
    expect(other.find('input[type=checkbox]').exists()).toBe(false);
    expect(other.text()).toContain('may suggest facts');
  });

  it('shows what still holds when suggestions could not be turned on', async () => {
    api.patchSettings.mockRejectedValueOnce(new Error('No'));
    const view = await open();
    const box = view.get<HTMLInputElement>('input[type=checkbox]');
    await box.setValue(true);
    await flushPromises();
    expect(view.get('[role=alert]').text()).toContain('No');
    expect(box.element.checked).toBe(false);
  });

  it('only shows it to who may only read', async () => {
    scopes = ['read'];
    proposals = [PROPOSAL];
    const view = await open();
    expect(rows(view)).toHaveLength(2);
    expect(view.get('article').text()).toContain('Prefers short answers.');
    expect(view.findAll('button')).toHaveLength(0);
    expect(view.find('textarea').exists()).toBe(false);
  });
});

describe('a project', () => {
  const show = (project: Partial<Project>) =>
    mount(ProjectMemory, { props: { project: { id: 'p1', status: 'executing', ...project } as Project }, global: { plugins: plugins() } });

  it('is left out, and taken in again', async () => {
    const view = show({});
    const box = view.get<HTMLInputElement>('input');
    expect(box.element.checked).toBe(true);
    await box.setValue(false);
    await flushPromises();
    expect(api.patchProjectsById).toHaveBeenLastCalledWith('p1', { withoutMemory: true });
    await view.setProps({ project: { id: 'p1', status: 'executing', withoutMemory: true } as Project });
    expect(box.element.checked).toBe(false);
    await box.setValue(true);
    await flushPromises();
    expect(api.patchProjectsById).toHaveBeenLastCalledWith('p1', { withoutMemory: false });
  });

  it('shows what still holds when that failed', async () => {
    api.patchProjectsById.mockRejectedValueOnce(new Error('No'));
    const view = show({});
    const box = view.get<HTMLInputElement>('input');
    await box.setValue(false);
    await flushPromises();
    expect(box.element.checked).toBe(true);
    expect(view.get('[role=alert]').text()).toContain('No');
  });

  it('is left out from the start, as is a small job', async () => {
    const { default: NewProjectForm } = await import('@/components/NewProjectForm.vue');
    const { default: NewJobForm } = await import('@/components/NewJobForm.vue');
    const { newJob, newProject } = await import('@/lib/drafts');
    const other = { FolderField: true, NewProjectCheckpoints: true, WorkerFields: true, LimitFields: true };
    for (const [Form, form, sent] of [[NewProjectForm, newProject, api.postProjects], [NewJobForm, newJob, api.postJobs]] as const) {
      Object.assign(form, { description: 'Do it', rootDirectory: '/w' });
      const view = mount(Form as never, { global: { plugins: plugins(), stubs: other } });
      await view.get('input[type=checkbox]').setValue(true);
      await view.get('form').trigger('submit');
      await flushPromises();
      expect(sent).toHaveBeenCalledWith(expect.objectContaining({ withoutMemory: true }));
      expect(form.withoutMemory).toBe(false);
    }
  });
});
