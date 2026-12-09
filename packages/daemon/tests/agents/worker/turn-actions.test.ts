import { describe, expect, it } from 'vitest';
import {
  describeAction,
  isAction,
  withActions,
} from '../../../src/agents/worker/turn-actions';

describe('turn actions', () => {
  it('counts calls that change something, not lookups or bookkeeping', () => {
    expect(isAction('task_update', { task_id: 'T1' })).toBe(true);
    expect(isAction('write_file', { path: 'a.js' })).toBe(true);
    expect(isAction('read_file', { path: 'a.js' })).toBe(false);
    expect(isAction('task_list', {})).toBe(false);
    expect(isAction('mark_handled', { handled: ['m1'] })).toBe(false);
    expect(isAction('manage_project_doc', { action: 'read' })).toBe(false);
    expect(isAction('manage_project_doc', { action: 'update_plan' })).toBe(
      true
    );
  });

  it('describes a call by the arguments that tell it apart', () => {
    expect(
      describeAction('task_update', {
        task_id: 'T1',
        status: 'done',
        note: 'Looks good',
      })
    ).toBe('task_update(task_id: T1, status: done)');
    expect(
      describeAction('respond', {
        messageId: '8c9b35f4',
        response: `Yes:\n${'touching intervals merge. '.repeat(5)}`,
      })
    ).toBe(
      'respond(messageId: 8c9b35f4, response: Yes: touching intervals merge. touching intervals merge. to…)'
    );
    // A block, a question or a command says what it was about
    expect(
      describeAction('task_block', {
        task_id: 'T2',
        reason: 'Do touching intervals merge?',
      })
    ).toBe('task_block(task_id: T2, reason: Do touching intervals merge?)');
    expect(
      describeAction('ask_user', { question: 'Which Node version?' })
    ).toBe('ask_user(question: Which Node version?)');
    expect(
      describeAction('execute_command', { command: 'node', args: ['--test'] })
    ).toBe('execute_command(command: node, args: --test)');
    expect(describeAction('project_complete', { summary: 'All done' })).toBe(
      'project_complete()'
    );
  });

  it('adds what the turn did to its answer, or stands for an empty one', () => {
    const done = ['task_update(task_id: T1, status: done)'];
    expect(withActions('Accepted T1.', done)).toBe(
      'Accepted T1.\n\n(Done in this turn: task_update(task_id: T1, status: done).)'
    );
    expect(withActions('', done)).toBe(
      '(Done in this turn: task_update(task_id: T1, status: done).)'
    );
    expect(withActions('Nothing to do.', [])).toBe('Nothing to do.');
  });

  it('lists at most twelve actions and counts the rest', () => {
    const many = Array.from(
      { length: 15 },
      (_, i) => `write_file(path: ${i}.md)`
    );
    const line = withActions('', many);
    expect(line).toContain('write_file(path: 11.md); and 3 more.)');
    expect(line).not.toContain('12.md');
  });
});
