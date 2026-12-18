import { describe, expect, it } from 'vitest';
import {
  answerMetadata,
  describeAction,
  isAction,
} from '../../../src/agents/worker/turn-actions';

describe('turn actions', () => {
  it('counts calls that change something, not lookups or bookkeeping', () => {
    expect(isAction('task_update', { task_id: 'T1' })).toBe(true);
    expect(isAction('write_file', { path: 'a.js' })).toBe(true);
    expect(isAction('read_file', { path: 'a.js' })).toBe(false);
    expect(isAction('task_list', {})).toBe(false);
    expect(isAction('mark_handled', { handled: ['m1'] })).toBe(false);
    // Its text isn't kept for the next turn: a record would say it was read
    expect(isAction('read_playbook', { id: 'review-submission' })).toBe(false);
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
    ).toBe('task_update with task_id T1, status done');
    expect(
      describeAction('respond', {
        messageId: '8c9b35f4',
        response: `Yes:\n${'touching intervals merge. '.repeat(5)}`,
      })
    ).toBe(
      'respond with messageId 8c9b35f4, response "Yes: touching intervals merge. touching intervals merge. to…"'
    );
    // A block, a question or a command says what it was about
    expect(
      describeAction('task_block', {
        task_id: 'T2',
        reason: 'Do touching intervals merge?',
      })
    ).toBe('task_block with task_id T2, reason "Do touching intervals merge?"');
    expect(
      describeAction('ask_user', { question: 'Which Node version?' })
    ).toBe('ask_user with question "Which Node version?"');
    expect(
      describeAction('execute_command', { command: 'node', args: ['--test'] })
    ).toBe('execute_command with command node, args --test');
    expect(describeAction('project_complete', { summary: 'All done' })).toBe(
      'project_complete'
    );
  });

  it('keeps what the turn did as metadata, and nothing when it did nothing', () => {
    expect(answerMetadata(['task_update with task_id T1'])).toEqual({
      actions: ['task_update with task_id T1'],
    });
    expect(answerMetadata([])).toBeUndefined();
  });

  it('writes no call that looks like code', () => {
    // Answers that held `tool(...)` lines were copied by the model
    expect(
      describeAction('task_update', { task_id: 'T1', status: 'done' })
    ).not.toMatch(/\w\(/);
  });
});
