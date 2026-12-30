import type { McpConnection, Outgoing, Project, ProjectConnections } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, toValue } from 'vue';

const api = vi.hoisted(() => ({ putProjectsByIdConnections: vi.fn() }));
const scopes = new Set<string>();
const outside = ref<ProjectConnections>();
const connections = ref<McpConnection[]>([]);
const went = ref<Outgoing[]>([]);
const asked: boolean[] = [];
vi.mock('@/api/client', () => ({ api, may: (scope: string) => scopes.has(scope), describeError: String }));
vi.mock('@/api/queries', () => ({
  useOutside: () => ({ data: outside, error: ref(null) }),
  useConnections: () => ({ data: connections, error: ref(null) }),
  usePositions: () => ({ data: ref(new Map([['coder', { id: 'coder', name: 'Coder', role: 'worker' }]])), error: ref(null) }),
  useOutgoing: (_project: unknown, enabled: unknown) => {
    asked.push(toValue(enabled as boolean));
    return { data: went, error: ref(null) };
  },
}));

const { default: ProjectOutside } = await import('@/components/outside/ProjectOutside.vue');
const { sameOutside, startOutside } = await import('@/lib/outside');

const NOW: ProjectConnections = { connections: [], web: true, backends: ['claude'] };
const show = (project: Partial<Project> = {}) =>
  mount(ProjectOutside, { props: { project: { id: 'p1', status: 'executing', ...project } as Project }, global: { plugins: [VueQueryPlugin] } });
type View = ReturnType<typeof show>;
const box = (view: View, label: string) => view.findAll('label').find(l => l.text().startsWith(label))!.get<HTMLInputElement>('input');
const button = (view: View, name: string) => view.findAll('button').find(b => b.text() === name);
const save = async (view: View) => {
  await view.get('form').trigger('submit');
  await flushPromises();
};

enableAutoUnmount(afterEach);
beforeEach(() => {
  scopes.clear();
  ['read', 'approve', 'admin'].forEach(s => scopes.add(s));
  outside.value = NOW;
  connections.value = [{ id: 'github', tools: [{ state: 'on' }, { state: 'off' }] } as McpConnection];
  went.value = [];
  asked.length = 0;
  api.putProjectsByIdConnections.mockReset().mockImplementation(async (_id: string, body: object) => ({ ...body, backends: ['claude'] }));
});

describe('the helpers', () => {
  it('send nothing for the usual, and compare without order', () => {
    expect(startOutside({ connections: [], web: true })).toEqual({});
    expect(startOutside({ connections: [], web: false })).toEqual({ web: false });
    const a = { connection: 'a', positions: ['x', 'y'] };
    expect(sameOutside({ connections: [a, { connection: 'b' }], web: true }, { connections: [{ connection: 'b' }, { connection: 'a', positions: ['y', 'x'] }], web: true })).toBe(true);
  });
});

describe('a project', () => {
  it('saves what was changed, and only then', async () => {
    const view = show();
    expect(view.text()).toContain('1 tool on');
    expect(button(view, 'Save')!.attributes('disabled')).toBeDefined();
    await box(view, 'github').setValue(true);
    expect(view.get('[role="note"]').text()).toContain('web address');
    await save(view);
    expect(api.putProjectsByIdConnections).toHaveBeenCalledWith('p1', { connections: [{ connection: 'github' }], web: true });
  });

  it('keeps an edit when it is read again, and says it changed elsewhere', async () => {
    const view = show();
    await box(view, 'github').setValue(true);
    outside.value = { ...NOW, web: false };
    await flushPromises();
    expect(box(view, 'github').element.checked).toBe(true);
    expect(box(view, 'Workers may use the web').element.checked).toBe(true);
    expect(view.get('[role="status"]').text()).toContain('changed elsewhere');
    await button(view, 'Show what it has now')!.trigger('click');
    expect(box(view, 'github').element.checked).toBe(false);
    expect(box(view, 'Workers may use the web').element.checked).toBe(false);
  });

  it('follows what is read while nobody edits', async () => {
    const view = show();
    outside.value = { ...NOW, connections: [{ connection: 'gone' }] };
    await flushPromises();
    expect(box(view, 'gone').element.checked).toBe(true);
    expect(view.text()).toContain('no more');
    expect(view.text()).toContain('models they run on: claude');
  });

  it('can only be read without the right to change it', () => {
    scopes.delete('approve');
    outside.value = { ...NOW, connections: [{ connection: 'github', positions: ['coder'] }], web: false };
    const view = show();
    expect(view.find('input').exists()).toBe(false);
    expect(view.text()).toContain('github (coder)');
    expect(view.text()).toContain('The web is off');
  });

  it('shows nothing once archived', () => {
    expect(show({ status: 'archived' }).text()).toBe('');
  });

  it('loads what went out only when opened, and shows it as plain text', async () => {
    went.value = [{ number: 1, at: '2026-12-30T12:00:00.000Z', workerId: 'w1', kind: 'browse', target: '<img src=x onerror=alert(1)> https://evil.example/' + 'a'.repeat(300) }];
    const view = show();
    expect(asked).toEqual([false]);
    expect(view.text()).not.toContain('evil.example');
    await button(view, 'What went out')!.trigger('click');
    expect(view.text()).toContain('<img src=x');
    expect(view.find('img').exists()).toBe(false);
    expect(view.find('a').exists()).toBe(false);
    expect(view.get('.what').text()).toContain('…');
    await button(view, 'Show all')!.trigger('click');
    expect(view.get('.what').text()).toContain('a'.repeat(300));
  });
});
