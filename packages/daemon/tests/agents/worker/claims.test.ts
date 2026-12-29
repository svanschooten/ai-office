import { describe, expect, it } from 'vitest';
import {
  checkClaims,
  claimNote,
  lostActions,
  lostNote,
  claimsTooMuch,
} from '../../../src/agents/worker/claims';

const TOOLS = ['read_file', 'mark_handled', 'task_update', 'notify_worker'];
const ran = (...tools: string[]) => new Set(tools);

describe('claims in an answer', () => {
  it('finds a copied record of calls that did not run, and takes it out', () => {
    const claims = checkClaims(
      'Accepted.\n\n(Done in this turn: task_update(task_id: T2, status: done); notify_worker(workerId: w).)',
      TOOLS,
      ran()
    );
    expect(claims).toEqual({
      unbacked: ['task_update', 'notify_worker'],
      markup: false,
      text: 'Accepted.',
    });
    expect(claimsTooMuch(claims)).toBe(true);
  });

  it("takes out a copy of the office's note, naming its tools", () => {
    const claims = checkClaims(
      "[Office record] In your previous turn you called: task_update with task_id T2, status done. These ran; don't repeat them unless something changed.",
      TOOLS,
      ran()
    );
    expect(claims.unbacked).toEqual(['task_update']);
    expect(claims.text).toBe('');
  });

  it('takes out a copy whose calls did run, without claiming anything', () => {
    const claims = checkClaims(
      'Done.\n\n(Done in this turn: task_update(task_id: T2, status: done).)',
      TOOLS,
      ran('task_update')
    );
    expect(claims).toEqual({ unbacked: [], markup: false, text: 'Done.' });
    expect(claimsTooMuch(claims)).toBe(false);
  });

  it('finds a call written as text, and markup the backend did not parse', () => {
    expect(
      checkClaims('I ran task_update(task_id: T1).', TOOLS, ran()).unbacked
    ).toEqual(['task_update']);
    const markup = checkClaims(
      'Let me accept it.\n<tool_call>{"name": "task_update", "arguments": {}}</tool_call>',
      TOOLS,
      ran()
    );
    expect(markup).toEqual({
      unbacked: ['task_update'],
      markup: true,
      text: 'Let me accept it.',
    });
  });

  it('leaves lookups, bookkeeping and plain answers alone', () => {
    const plain =
      'merge(a, b) keeps its input; read_file(x) and mark_handled(y) showed it.';
    expect(checkClaims(plain, TOOLS, ran())).toEqual({
      unbacked: [],
      markup: false,
      text: plain,
    });
  });

  it('does not take a function named like a tool for a call', () => {
    const text = 'respond(req, res) calls notify_worker(user) when it fails.';
    expect(checkClaims(text, TOOLS, ran())).toEqual({
      unbacked: [],
      markup: false,
      text,
    });
  });

  it('takes a quote of a note it was shown for no claim, but not a new one', () => {
    const note =
      '[Office record] In your previous turn you called: task_update with task_id T1.';
    expect(checkClaims(note, TOOLS, ran(), `${note}\n\nNext.`)).toEqual({
      unbacked: [],
      markup: false,
      text: '',
    });
    expect(
      checkClaims(note.replace('T1', 'T2'), TOOLS, ran(), note).unbacked
    ).toEqual(['task_update']);
  });

  it('asks for the call itself', () => {
    expect(
      claimNote({ unbacked: ['task_update'], markup: false, text: '' })
    ).toBe(
      'Your answer says you called task_update, but it did not run in this turn: writing a call does nothing, only calling the tool does. Call it now if you meant to.'
    );
    expect(
      claimNote({
        unbacked: ['task_update', 'notify_worker'],
        markup: false,
        text: '',
      })
    ).toContain('called task_update and notify_worker, but they did not run');
    expect(claimNote({ unbacked: [], markup: true, text: '' })).toContain(
      'a tool call written as text'
    );
  });
});

describe('lostActions', () => {
  it('asks only for tools that do something and that the worker has', () => {
    const lost = new Set([
      'mark_handled',
      'read_file',
      'write_file',
      'made_up',
    ]);
    const tools = ['mark_handled', 'read_file', 'write_file', 'respond'];
    expect(lostActions(lost, tools)).toEqual(['write_file']);
    expect(lostNote(['write_file', 'respond'])).toContain(
      'write_file and respond inside the arguments of another call, so they did not run. Call them now'
    );
  });
});
