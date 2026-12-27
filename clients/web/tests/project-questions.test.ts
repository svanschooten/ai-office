import type { ProjectAnswers } from '@svanschooten/ai-office-contract';
import { VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, expect, it, vi } from 'vitest';
import { ref } from 'vue';

const data = ref<Pick<ProjectAnswers, 'questions' | 'notes'>>();
const api = vi.hoisted(() => ({ postProjectsByIdAnswers: vi.fn(), postProjectsByIdReEvaluate: vi.fn(), postProjectsByIdDismissAmbiguity: vi.fn() }));
vi.mock('@/api/queries', () => ({ useAnswers: () => ({ data, error: ref(null) }) }));
vi.mock('@/api/client', () => ({ may: () => true, describeError: String, api }));

const { default: ProjectQuestions } = await import('@/components/project/ProjectQuestions.vue');
const { forgetDrafts } = await import('@/lib/drafts');

const show = (status: 'proposed' | 'awaiting_plan_approval' | 'executing' | 'cancelled') =>
  mount(ProjectQuestions, { props: { project: { id: 'p1', status } }, global: { plugins: [VueQueryPlugin] } });
const button = (view: ReturnType<typeof show>, name: string) => view.findAll('button').find(b => b.text() === name);

beforeEach(() => {
  forgetDrafts();
  Object.values(api).forEach(f => f.mockReset().mockResolvedValue({}));
  data.value = { questions: [{ question: 'Which colour?', kind: 'question', answer: 'Blue' }, { question: 'How fast?', kind: 'question' }], notes: 'Lea: use **ports**' };
});

it('answers an open question, and shows what is written down elsewhere', async () => {
  const view = show('executing');
  expect(view.text()).toContain('Lea: use ports');
  expect(view.findAll('textarea')).toHaveLength(1);
  await view.get('textarea').setValue(' Very ');
  await view.get('form').trigger('submit');
  await flushPromises();
  expect(api.postProjectsByIdAnswers).toHaveBeenCalledWith('p1', { question: 'How fast?', answer: 'Very' });
  expect(view.get('textarea').element.value).toBe('');
  expect(button(view, 'Analyze again')).toBeUndefined();
});

it('changes an answer, and keeps the draft of one that fails', async () => {
  const view = show('executing');
  await button(view, 'Change')!.trigger('click');
  const [first] = view.findAll('textarea');
  expect(first!.element.value).toBe('Blue');
  await first!.setValue('Red');
  api.postProjectsByIdAnswers.mockRejectedValueOnce(new Error('no'));
  await view.findAll('form')[0]!.trigger('submit');
  await flushPromises();
  expect(view.text()).toContain('no');
  expect(view.findAll('textarea')[0]!.element.value).toBe('Red');
  await view.findAll('form')[0]!.trigger('submit');
  await flushPromises();
  expect(view.findAll('textarea')).toHaveLength(1);
});

it('says that the plan stays as it is while it waits for approval', () => {
  expect(show('awaiting_plan_approval').text()).toContain('reject the plan');
  expect(show('executing').text()).not.toContain('reject the plan');
});

it('offers a new analysis before the team is approved, and nothing once it has ended', async () => {
  const view = show('proposed');
  await button(view, 'Analyze again')!.trigger('click');
  expect(api.postProjectsByIdReEvaluate).toHaveBeenCalledWith('p1');
  const ended = show('cancelled');
  expect(ended.findAll('button')).toHaveLength(0);
  expect(ended.text()).toContain('Not answered');
});

it('dismisses only what is unclear, which can still be answered', async () => {
  data.value = { questions: [{ question: 'How fast?', kind: 'question' }, { question: 'The tone', kind: 'ambiguity' }], notes: '' };
  const view = show('executing');
  expect(view.findAll('button').filter(b => b.text() === 'Dismiss')).toHaveLength(1);
  await button(view, 'Dismiss')!.trigger('click');
  await flushPromises();
  expect(api.postProjectsByIdDismissAmbiguity).toHaveBeenCalledWith('p1', { ambiguity: 'The tone' });
  data.value = { questions: [{ question: 'The tone', kind: 'ambiguity', dismissed: true }], notes: '' };
  await flushPromises();
  expect(view.text()).toContain('Dismissed');
  expect(view.findAll('textarea')).toHaveLength(0);
  await button(view, 'Answer it')!.trigger('click');
  expect(view.findAll('textarea')).toHaveLength(1);
});
