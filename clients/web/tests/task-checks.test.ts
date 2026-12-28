import type { Task } from '@svanschooten/ai-office-contract';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import TaskChecks from '@/components/project/TaskChecks.vue';

type Run = NonNullable<Task['checkRun']>;
const result = (fields: Partial<Run['results'][number]>) => ({
  id: 'tests', command: 'npm test', required: true, outcome: 'passed' as const, ...fields,
});
const show = (results: Run['results'], bounces = 0) =>
  mount(TaskChecks, { props: { run: { at: '2026-12-16T10:00:00.000Z', results, bounces } } });

describe('the checks of a task', () => {
  it('leads with what failed, and shows its output as text', () => {
    const view = show(
      [
        result({}),
        result({ id: 'lint', outcome: 'failed', exitCode: 2, required: false, output: '<b>bad</b>' }),
        result({ id: 'slow', outcome: 'failed', timedOut: true }),
      ],
      2
    );
    expect(view.get('summary').text()).toBe('Checks: 1 failed, 1 optional failed, 1 passed');
    expect(view.get('summary').classes()).toContain('tone-danger');
    expect(view.text()).toContain('lint failed, exit code 2, optional');
    expect(view.text()).toContain('slow failed, stopped at its timeout');
    expect(view.get('pre').text()).toBe('<b>bad</b>');
    expect(view.text()).toContain('Sent back by its checks 2 times.');
  });

  it('says that a file the check runs was changed', () => {
    const view = show([result({ changed: ['check.js', 'b.js'] })]);
    expect(view.text()).toContain('tests passed, changed since the work started: check.js, b.js');
  });

  it('is milder about an optional check that failed', () => {
    const view = show([result({}), result({ id: 'lint', outcome: 'failed', required: false })]);
    expect(view.get('summary').text()).toBe('Checks: 1 optional failed, 1 passed');
    expect(view.get('summary').classes()).toContain('tone-warn');
    expect(view.html()).not.toContain('tone-danger');
  });

  it('never shows a check that did not run as passed', () => {
    const view = show([result({}), result({ id: 'lint', outcome: 'not_run', reason: 'no sandbox' })]);
    expect(view.get('summary').classes()).toContain('tone-muted');
    expect(view.text()).toContain('lint not run, no sandbox');
  });
});
