import type { Project, Usage } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const api = vi.hoisted(() => ({ postProjectsByIdAccept: vi.fn(), postProjectsByIdChange: vi.fn() }));
const scopes = new Set<string>();
const usage = ref<Usage>();
vi.mock('@/api/client', () => ({ api, may: (scope: string) => scopes.has(scope), describeError: String }));
vi.mock('@/api/queries', () => ({ useUsage: () => ({ data: usage, error: ref(null) }) }));

const { default: ProjectResult } = await import('@/components/project/ProjectResult.vue');
const { limitOf, resultsOf } = await import('@/lib/result');

const PROJECT = { id: 'p1', name: 'Shop', status: 'completed', updatedAt: '2026-01-02' } as Project;
const used = (limit: object) =>
  ({ totals: { inputTokens: 900, outputTokens: 100, cost: 0.5 }, budget: { limit, spent: [] } }) as unknown as Usage;
const open = (change: Partial<Project> = {}) => {
  const view = mount(ProjectResult, { props: { project: { ...PROJECT, ...change } }, attachTo: document.body, global: { plugins: [VueQueryPlugin] } });
  return { view, button: (name: string) => view.findAll('button').find(b => b.text() === name) };
};
const dialog = () => document.querySelector('.dialog')!;
const type = async (field: string, text: string) => {
  const input = dialog().querySelector<HTMLInputElement>(field)!;
  input.value = text;
  input.dispatchEvent(new Event('input'));
  await flushPromises();
};
const submit = () => dialog().querySelector<HTMLButtonElement>('button[type=submit]')!;
const send = async () => {
  dialog().querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await flushPromises();
};

enableAutoUnmount(afterEach);
beforeEach(() => {
  Object.values(api).forEach(f => f.mockReset().mockResolvedValue({}));
  scopes.clear();
  scopes.add('approve');
  usage.value = used({});
});

describe('the result of a project', () => {
  it('is only there once the project is completed', () => {
    expect(open({ status: 'executing' }).view.find('.result').exists()).toBe(false);
  });

  it('is accepted, and says so', async () => {
    const { view, button } = open();
    await button('Accept')!.trigger('click');
    await flushPromises();
    expect(api.postProjectsByIdAccept).toHaveBeenCalledWith('p1');
    await view.setProps({ project: { ...PROJECT, acceptedAt: '2026-01-03T00:00:00Z' } });
    expect(view.text()).toContain('You accepted the result');
    expect(button('Accept')).toBeUndefined();
    // A change can still be asked for
    expect(button('Ask for a change')).toBeDefined();
  });

  it('keeps what was typed for its own project only', async () => {
    const { view, button } = open();
    await button('Ask for a change')!.trigger('click');
    await flushPromises();
    await type('textarea', 'Words for the shop');
    // The same project again, as an event refreshes it
    await view.setProps({ project: { ...PROJECT, updatedAt: '2026-01-04' } });
    expect(dialog().querySelector('textarea')!.value).toBe('Words for the shop');

    await view.setProps({ project: { ...PROJECT, id: 'p2', name: 'Blog' } });
    await flushPromises();
    expect(document.querySelector('.dialog')).toBeNull();
    await button('Ask for a change')!.trigger('click');
    await flushPromises();
    expect(dialog().querySelector('textarea')!.value).toBe('');
  });

  it('is left alone by a token that may only read', () => {
    scopes.clear();
    expect(open().view.findAll('button')).toHaveLength(0);
  });

  it('is changed as asked, within what the change may use', async () => {
    const { button } = open();
    await button('Ask for a change')!.trigger('click');
    await flushPromises();
    expect(dialog().textContent).toContain('So far the project cost');
    expect(dialog().textContent).toContain('there is none to what the change may use');
    expect(submit().disabled).toBe(true);
    await type('textarea', ' Make it blue ');
    await type('input[inputmode=decimal]', '-1');
    expect(dialog().textContent).toContain('Dollars: give a number above 0, such as 0.5.');
    expect(submit().disabled).toBe(true);
    await type('input[inputmode=decimal]', '0.5');
    expect(dialog().textContent).not.toContain('there is none');
    await send();
    expect(api.postProjectsByIdChange).toHaveBeenCalledWith('p1', { change: 'Make it blue', more: { cost: 0.5 } });
    expect(document.querySelector('.dialog')).toBeNull();
  });

  it('keeps the words when that fails, also once the dialog is closed', async () => {
    api.postProjectsByIdChange.mockRejectedValue(new Error('over its budget'));
    usage.value = used({ cost: 1 });
    const { button } = open();
    await button('Ask for a change')!.trigger('click');
    await flushPromises();
    expect(dialog().textContent).toContain('what is left of the budget');
    await type('textarea', 'Bluer');
    await send();
    expect(api.postProjectsByIdChange).toHaveBeenCalledWith('p1', { change: 'Bluer' });
    expect(dialog().textContent).toContain('over its budget');
    [...dialog().querySelectorAll('button')].find(b => b.textContent?.trim() === 'Cancel')!.click();
    await flushPromises();
    await button('Ask for a change')!.trigger('click');
    await flushPromises();
    expect(dialog().querySelector('textarea')!.value).toBe('Bluer');
  });
});

it('puts what was not accepted yet first, then the latest', () => {
  const project = (id: string, more: Partial<Project>) => ({ ...PROJECT, id, ...more });
  const accepted = { acceptedAt: '2026-01-05' };
  expect(
    resultsOf([
      project('old', { updatedAt: '2026-01-01' }),
      project('taken', { ...accepted, updatedAt: '2026-01-09' }),
      project('busy', { status: 'executing' }),
      project('new', { updatedAt: '2026-01-03' }),
    ]).map(p => p.id)
  ).toEqual(['new', 'old', 'taken']);
});

it('reads a limit as it was typed', () => {
  expect(limitOf(' ', true)).toEqual({});
  expect(limitOf('1e3', true)).toEqual({ value: 1000 });
  for (const text of ['1.5', '20.000', '20,000']) expect(limitOf(text, true).problem).toContain('whole');
  expect(limitOf('0,5', false).problem).toContain('0.5');
  expect(limitOf('x', false).problem).toContain('above 0');
});
