import { describe, expect, it } from 'vitest';
import {
  answerMetadata,
  describeAction,
  isAction,
  runOf,
} from '../../../src/agents/worker/turn-actions';

describe('turn actions', () => {
  it('counts calls that change something, not lookups or bookkeeping', () => {
    expect(isAction('task_update', { task_id: 'T1' })).toBe(true);
    expect(isAction('write_file', { path: 'a.js' })).toBe(true);
    expect(isAction('read_file', { path: 'a.js' })).toBe(false);
    expect(isAction('task_list', {})).toBe(false);
    expect(isAction('mark_handled', { handled: ['m1'] })).toBe(false);
    // Its text isn't kept for the next turn: a record would say it was read
    expect(isAction('read_playbook', { id: 'write-tests' })).toBe(false);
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

  it('says how a program ended', () => {
    const args = { command: 'node --test', args: ['a.test.js'] };
    const ended = (exitCode: number | null, timedOut = false) =>
      describeAction('execute_command', args, { exitCode, timedOut });
    const ran = 'execute_command with command node --test, args a.test.js';
    expect(ended(0)).toBe(`${ran}, which succeeded (exit code 0)`);
    expect(ended(1)).toBe(`${ran}, which failed (exit code 1)`);
    expect(ended(null)).toBe(`${ran}, which stopped before it ended`);
    expect(ended(null, true)).toBe(`${ran}, which stopped at its time limit`);
    expect(describeAction('execute_code', {}, { exitCode: 1 })).toBe(
      'execute_code, which failed (exit code 1)'
    );
    // Only of tools that run one
    expect(describeAction('write_file', { path: 'a' }, { exitCode: 1 })).toBe(
      'write_file with path a'
    );
  });

  it('tells the program a call ran', () => {
    const result = { stdout: '', exitCode: 1, timedOut: false };
    expect(
      runOf('execute_command', { command: 'node', args: ['a.js'] }, result)
    ).toEqual({ command: 'node a.js', exitCode: 1, timedOut: false });
    expect(
      runOf('execute_code', { language: 'python', code: 'x' }, result)
    ).toMatchObject({ command: 'a python script', scratch: true });
    const command = (args: object) => runOf('execute_command', args, result);
    // The same command, however the model gives it
    for (const args of [
      { command: 'node --test a.js' },
      { command: 'node', args: ['--test', 'a.js'] },
      { command: 'node  --test a.js', args: ['--test', 'a.js'], cwd: './' },
    ]) {
      expect(command(args)).toEqual({
        command: 'node --test a.js',
        exitCode: 1,
        timedOut: false,
      });
    }
    // Another folder makes it another command
    expect(command({ command: 'npm test', cwd: 'packages/a/' })?.command).toBe(
      'npm test (in packages/a)'
    );
    expect(command({ command: 'node -e "f(1)"' })?.scratch).toBe(true);
    expect(command({ command: 'ls', args: ['-la'] })?.scratch).toBe(true);
    expect(command({ command: 'node -c a.js' })?.scratch).toBeUndefined();
    expect(runOf('read_file', { path: 'a' }, result)).toBeUndefined();
    expect(runOf('execute_command', {}, 'text')).toBeUndefined();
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
