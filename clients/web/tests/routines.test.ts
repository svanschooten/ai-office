import { ApiRequestError, type McpConnection, type Position, type Routine, type RoutineRun } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { enableAutoUnmount, flushPromises, mount, type DOMWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, toValue } from 'vue';

const api = vi.hoisted(() => ({
  postRoutines: vi.fn(),
  patchRoutinesById: vi.fn(),
  deleteRoutinesById: vi.fn(),
  postRoutinesByIdRun: vi.fn(),
  postRoutinesByIdPause: vi.fn(),
  postRoutinesByIdResume: vi.fn(),
}));
const scopes = new Set<string>();
const routines = ref<Routine[]>([]);
const runs = ref<RoutineRun[]>([]);
const positions = ref(new Map<string, Position>());
const connections = ref<McpConnection[]>([]);
vi.mock('@/api/client', () => ({ api, may: (scope: string) => scopes.has(scope), describeError: String }));
vi.mock('@/api/queries', () => ({
  useRoutines: () => ({ data: routines, error: ref(null) }),
  useRoutineRuns: () => ({ data: runs, error: ref(null) }),
  usePositions: (enabled: unknown) => ({ data: toValue(enabled as boolean) ? positions : ref(undefined), error: ref(null) }),
  useConnections: () => ({ data: connections, error: ref(null) }),
  useFolder: () => ({ data: ref(undefined), error: ref(null), isLoading: ref(false) }),
}));
vi.mock('@/api/settings', () => ({
  useBackends: () => ({ data: ref([{ id: 'claude' }]), error: ref(null), isLoading: ref(false) }),
  useModels: () => ({ data: ref([{ id: 'haiku', name: 'haiku' }]), error: ref(null), isLoading: ref(false) }),
}));

const { default: RoutineBook } = await import('@/components/routines/RoutineBook.vue');
const { default: RoutineForm } = await import('@/components/routines/RoutineForm.vue');
const { forgetDrafts } = await import('@/lib/drafts');
const { changesOf, comingUp, isOn, planOf, remarkOf, scheduleOf, typedOf, whenOf } = await import('@/lib/routines');

const WEEKLY: Routine = {
  id: 'R1', name: 'Weekly', kind: 'job', description: 'Sum it up', rootDirectory: '/work/notes', schedule: { at: ['08:00'], weekdays: ['monday'] },
  status: 'on', failures: 0, nextAt: '2099-01-05T08:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', budget: { cost: 0.5, tokens: 9000 },
};
const RUN: RoutineRun = { number: 1, routineId: 'R1', startedAt: '2026-01-05T08:00:01.000Z', dueAt: '2026-01-05T08:00:00.000Z', outcome: 'completed', projectId: 'p1', tokens: 1200, cost: 0.01 };

const global = { plugins: [VueQueryPlugin], stubs: { RouterLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } };
type View = ReturnType<typeof mount>;
const button = (view: View, name: string) => view.findAll('button').find(b => b.text() === name);
const press = async (view: View, name: string) => {
  await button(view, name)!.trigger('click');
  await flushPromises();
};
const save = async (view: View) => {
  await view.get('form').trigger('submit');
  await flushPromises();
};

enableAutoUnmount(afterEach);
beforeEach(() => {
  forgetDrafts();
  document.body.innerHTML = '';
  Object.values(api).forEach(f => f.mockReset().mockResolvedValue(WEEKLY));
  scopes.clear();
  ['read', 'interact', 'approve'].forEach(s => scopes.add(s));
  routines.value = [WEEKLY];
  runs.value = [];
  connections.value = [{ id: 'github', tools: [{ state: 'on' }] } as McpConnection];
  positions.value = new Map([['writer', { id: 'writer', name: 'Writer', role: 'worker' } as Position]]);
});

describe('when a routine runs', () => {
  it.each([
    [{ at: ['13:30', '08:00'] }, 'Every day at 08:00 and 13:30'],
    [{ at: ['08:00'], weekdays: ['thursday', 'monday'] }, 'Monday and Thursday at 08:00'],
    [{ at: ['08:00'], weekdays: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] }, 'Monday to Friday at 08:00'],
    [{ at: ['08:00'], monthDays: [15, 1] }, 'Day 1 and 15 of the month at 08:00'],
  ] as Array<[Routine['schedule'], string]>)('reads as %j', (schedule, text) => {
    expect(whenOf(schedule)).toBe(text);
    // Typed and back it is the same
    const typed = scheduleOf(typedOf({ ...WEEKLY, schedule }));
    expect('schedule' in typed && whenOf(typed.schedule)).toBe(text);
  });

  it('has the last day of a shorter month for the 31st', () => {
    const schedule = { at: ['08:00'], monthDays: [31] };
    expect(isOn(schedule, new Date(2026, 1, 28, 12))).toBe(true);
    expect(isOn(schedule, new Date(2026, 0, 30, 12))).toBe(false);
  });

  it('lists what is still to come of today, and only of those that are on', () => {
    const daily = { ...WEEKLY, id: 'R2', name: 'Daily', schedule: { at: ['07:00', '09:00'] } };
    // A Monday
    const days = comingUp([WEEKLY, daily, { ...daily, id: 'R3', status: 'paused' }], new Date(2026, 0, 5, 7, 30), 8);
    const read = days.map(d => d.runs.map(r => `${r.time} ${r.routine.id}`));
    expect(read[0]).toEqual(['08:00 R1', '09:00 R2']);
    expect(read[1]).toEqual(['07:00 R2', '09:00 R2']);
    expect(read[7]).toEqual(['07:00 R2', '08:00 R1', '09:00 R2']);
  });

  it('says why a run is not as planned', () => {
    expect(remarkOf(RUN)).toBe('');
    expect(remarkOf({ ...RUN, startedAt: '2026-01-05T10:00:00.000Z' })).toMatch(/^Missed at .*, done later$/);
    expect(remarkOf({ ...RUN, dueAt: undefined })).toBe('Started by you');
    expect(remarkOf({ ...RUN, note: 'No room' })).toBe('No room');
  });

  it.each([
    [{ at: [''] }, 'Give a time.'],
    [{ every: 'week' as const, weekdays: [] }, 'Choose a day of the week.'],
    [{ every: 'month' as const, monthDays: '0, 15' }, 'Give days of the month'],
    [{ kind: 'project' as const, limits: { cost: '', tokens: '' } }, 'Give a limit'],
    [{ backend: 'claude' }, 'Choose a model'],
  ])('needs more than %j', (wrong, problem) => {
    const plan = planOf({ ...typedOf(WEEKLY), ...wrong });
    expect('problem' in plan && plan.problem).toContain(problem);
  });

  it('sends only what differs, and null for what it has no more', () => {
    const after = (change: object) => {
      const plan = planOf({ ...typedOf({ ...WEEKLY, position: 'writer' }), ...change });
      return 'plan' in plan ? changesOf({ ...WEEKLY, position: 'writer' }, plan.plan) : plan;
    };
    expect(after({})).toEqual({});
    expect(after({ position: '', limits: { cost: '0.5', tokens: '' } })).toEqual({ position: null, budget: { cost: 0.5, tokens: null } });
    expect(after({ limits: { cost: '', tokens: '' }, at: ['09:00'] })).toEqual({ budget: null, schedule: { at: ['09:00'], weekdays: ['monday'] } });
  });
});

describe('the form', () => {
  const filled = async (props = {}) => {
    const view = mount(RoutineForm, { global, props });
    await view.get('textarea').setValue(' Sum it up ');
    await view.get('input[placeholder^="/home"]').setValue('/work/notes');
    return view;
  };

  it('adds a small job on Mondays, and forgets what was typed', async () => {
    const view = await filled();
    expect(view.text()).toContain('Monday at 08:00');
    // Who does it is the admin's to choose
    expect(view.text()).not.toContain('The assistant');
    await save(view);
    expect(api.postRoutines).toHaveBeenCalledWith({ kind: 'job', name: 'Sum it up', description: 'Sum it up', rootDirectory: '/work/notes', schedule: { at: ['08:00'], weekdays: ['monday'] } });
    expect(view.emitted('saved')).toHaveLength(1);
    expect(view.get('textarea').element.value).toBe('');
  });

  it('takes other days, more times, and a team with a limit', async () => {
    const view = await filled();
    await view.get('select').setValue('month');
    await view.get('[aria-label="Days of the month"]').setValue('15, 1');
    await press(view, 'Another time');
    await view.get('[aria-label="Time 2"]').setValue('13:30');
    await view.get('input[value="project"]').setValue();
    expect(view.get('[role="alert"]').text()).toContain('Give a limit');
    await save(view);
    expect(api.postRoutines).not.toHaveBeenCalled();
    await view.get('input[inputmode="decimal"]').setValue('2');
    await save(view);
    expect(api.postRoutines).toHaveBeenCalledWith(expect.objectContaining({ kind: 'project', schedule: { at: ['08:00', '13:30'], monthDays: [1, 15] }, budget: { cost: 2 } }));
  });

  it('takes the office files of the folder once they were shown', async () => {
    api.postRoutines.mockRejectedValueOnce(new ApiRequestError('It holds files', 409, 'confirmation_required', [{ path: '.ai-office/checks.yaml', message: 'checks' }]));
    const view = await filled();
    await save(view);
    expect(view.text()).toContain('.ai-office/checks.yaml');
    expect(view.emitted('saved')).toBeUndefined();
    expect(button(view, 'Use these files and add it')).toBeDefined();
    await save(view);
    expect(api.postRoutines).toHaveBeenLastCalledWith(expect.objectContaining({ acceptOfficeFiles: true }));
  });

  it('changes one, and asks nothing of the office when nothing differs', async () => {
    const view = await filled({ routine: WEEKLY });
    await save(view);
    expect(api.patchRoutinesById).not.toHaveBeenCalled();
    expect(view.emitted('saved')).toHaveLength(1);
    // What it is can't be changed
    expect(view.find('input[value="project"]').exists()).toBe(false);
    await view.get('[aria-label="Time"]').setValue('09:00');
    await save(view);
    expect(api.patchRoutinesById).toHaveBeenCalledWith('R1', { schedule: { at: ['09:00'], weekdays: ['monday'] } });
  });
});

describe('what a routine has from outside', () => {
  const given: Routine = { ...WEEKLY, connections: [{ connection: 'github', positions: ['writer', 'assistant'] }, { connection: 'gitlab' }], web: false };

  it('is sent only when chosen', async () => {
    const view = mount(RoutineForm, { global });
    await view.get('textarea').setValue('Sum it up');
    await view.get('input[placeholder^="/home"]').setValue('/work/notes');
    const box = (label: string) => view.findAll('label').find(l => l.text().startsWith(label))!.get('input');
    await box('github').setValue(true);
    await box('Workers may use the web').setValue(false);
    await save(view);
    expect(api.postRoutines).toHaveBeenCalledWith(expect.objectContaining({ connections: [{ connection: 'github' }], web: false }));
  });

  it('is compared without caring for order', () => {
    const after = (change: object) => {
      const plan = planOf({ ...typedOf(given), ...change });
      return 'plan' in plan ? changesOf(given, plan.plan) : plan;
    };
    expect(after({})).toEqual({});
    expect(after({ connections: [{ connection: 'gitlab' }, { connection: 'github', positions: ['assistant', 'writer'] }] })).toEqual({});
    expect(after({ connections: [], web: true })).toEqual({ connections: null, web: true });
    expect(after({ textRule: 'local' })).toEqual({ textRule: 'local' });
    expect(after({ connections: [{ connection: 'github', positions: [] }] })).toEqual({ problem: 'Choose at least one position, or give it to all workers.' });
  });

  it('is cleared with the form, and shows on the card', async () => {
    const view = mount(RoutineForm, { global, props: { routine: given } });
    for (const name of ['github', 'gitlab']) await view.findAll('label').find(l => l.text().startsWith(name))!.get('input').setValue(false);
    await view.findAll('label').find(l => l.text() === 'Workers may use the web')!.get('input').setValue(true);
    await save(view);
    expect(api.patchRoutinesById).toHaveBeenCalledWith('R1', { connections: null, web: true });
    routines.value = [given];
    const book = mount(RoutineBook, { global });
    expect(book.text()).toContain('github (writer, assistant); gitlab (all workers)');
    expect(book.text()).toContain('No web');
  });
});

describe('the routines', () => {
  const show = () => mount(RoutineBook, { global, attachTo: document.body });

  it('shows the next and last run, with what it made and its history', async () => {
    routines.value = [{ ...WEEKLY, lastRun: RUN }];
    runs.value = [{ ...RUN, number: 2, outcome: 'failed', note: 'No room', projectId: undefined }, RUN];
    const view = show();
    expect(view.text()).toContain('Monday at 08:00');
    expect(view.text()).toContain('$0.5 and 9K tokens');
    expect(view.get('dd a').attributes('href')).toBe('/projects/p1');
    expect(view.find('table').exists()).toBe(false);
    await press(view, 'History');
    const rows = view.findAll('tbody tr').map((r: DOMWrapper<Element>) => r.text());
    expect(rows[0]).toContain('Failed');
    expect(rows[0]).toContain('No room');
    expect(rows).toHaveLength(2);
  });

  it('runs, pauses and removes one', async () => {
    const view = show();
    await press(view, 'Run now');
    expect(api.postRoutinesByIdRun).toHaveBeenCalledWith('R1', {});
    await press(view, 'Pause');
    expect(api.postRoutinesByIdPause).toHaveBeenCalledWith('R1');
    await press(view, 'Remove');
    expect(api.deleteRoutinesById).not.toHaveBeenCalled();
    document.body.querySelector<HTMLFormElement>('.dialog form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(api.deleteRoutinesById).toHaveBeenCalledWith('R1');
  });

  it('puts one that stopped first, and has it go on once changed files are accepted', async () => {
    routines.value = [{ ...WEEKLY, id: 'R3', name: 'Another', status: 'paused', nextAt: undefined }, WEEKLY, { ...WEEKLY, id: 'R2', name: 'Broken', status: 'stopped', failures: 3, nextAt: undefined }];
    api.postRoutinesByIdResume.mockRejectedValueOnce(new ApiRequestError('They changed', 409, 'confirmation_required', [{ path: '.ai-office/checks.yaml', message: 'checks' }]));
    const view = show();
    expect(view.findAll('article h2').map(h => h.text())).toEqual(['Broken', 'Weekly', 'Another']);
    expect(view.get('article').text()).toContain('3 runs in a row went wrong');
    await press(view, 'Resume');
    expect(view.text()).toContain('.ai-office/checks.yaml');
    await press(view, 'Use these files and resume');
    expect(api.postRoutinesByIdResume).toHaveBeenLastCalledWith('R2', { acceptOfficeFiles: true });
  });

  it('only shows them to a token that may not approve', () => {
    scopes.delete('approve');
    routines.value = [{ ...WEEKLY, nextAt: '2020-01-05T08:00:00.000Z' }];
    const view = show();
    expect(view.findAll('button').map(b => b.text())).toEqual(['History']);
    expect(view.text()).toContain('waits until its folder is free');
  });

  it('starts empty', () => {
    routines.value = [];
    expect(show().text()).toContain('No routines yet');
  });
});
