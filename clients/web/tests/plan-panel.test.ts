import type { Plan } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';

const data = ref<Plan>();
const api = vi.hoisted(() => ({ postProjectsByIdApprovePlan: vi.fn(), postProjectsByIdRejectPlan: vi.fn() }));
vi.mock('@/api/queries', () => ({ usePlan: () => ({ data, error: ref(null) }) }));
vi.mock('@/api/client', () => ({ may: () => true, describeError: String, api }));

const { default: PlanPanel } = await import('@/components/project/PlanPanel.vue');

const plan = (text: string, status: Plan['status'] = 'awaiting_plan_approval'): Plan => ({
  projectId: 'p1',
  status,
  plan: text,
  version: `v-${text}`,
  empty: text === '',
});
const show = () =>
  mount(PlanPanel, {
    props: { projectId: 'p1', awaiting: true, etag: '"1"' },
    global: { plugins: [VueQueryPlugin] },
    attachTo: document.body,
  });
const button = (view: ReturnType<typeof show>, name: string) => view.findAll('button').find(b => b.text() === name);

beforeEach(() => {
  document.body.innerHTML = '';
  Object.values(api).forEach(f => f.mockReset().mockResolvedValue({}));
  data.value = plan('Build a site');
});

it('answers the plan it shows', async () => {
  const view = show();
  await button(view, 'Approve plan')!.trigger('click');
  await flushPromises();
  expect(api.postProjectsByIdApprovePlan).toHaveBeenCalledWith('p1', { plan: 'v-Build a site' }, { ifMatch: '"1"' });

  await button(view, 'Reject')!.trigger('click');
  await flushPromises();
  const reason = document.querySelector('textarea')!;
  reason.value = 'Smaller';
  reason.dispatchEvent(new Event('input'));
  await nextTick();
  document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
  await flushPromises();
  expect(api.postProjectsByIdRejectPlan).toHaveBeenCalledWith(
    'p1',
    { reason: 'Smaller', plan: 'v-Build a site' },
    { ifMatch: '"1"' }
  );
});

it('says that the plan changed while it waits, not that a new one came in', async () => {
  data.value = plan('Draft', 'planning');
  const view = show();
  data.value = plan('Build a site');
  await nextTick();
  expect(view.text()).not.toContain('has changed');
  data.value = plan('Build a shop');
  await nextTick();
  expect(view.text()).toContain('has changed');
  expect(view.text()).toContain('Build a shop');
});

it("doesn't take the plan of another project for a change", async () => {
  const view = show();
  data.value = plan('Build a shop');
  await nextTick();
  expect(view.text()).toContain('has changed');
  data.value = { ...plan('Paint a wall'), projectId: 'p2' };
  await nextTick();
  expect(view.text()).toContain('Paint a wall');
  expect(view.text()).not.toContain('has changed');
});

it('says that a plan is empty, and only lets you reject it', () => {
  data.value = plan('');
  const view = show();
  expect(view.text()).toContain('The plan is empty');
  expect(button(view, 'Approve plan')).toBeUndefined();
  expect(button(view, 'Reject')).toBeDefined();
});
