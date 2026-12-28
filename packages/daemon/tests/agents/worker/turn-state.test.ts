import type { StoredMessage } from '@svanschooten/ai-office-core/message';
import {
  Decision,
  MAX_UNDECIDED_TURNS,
  howToDecide,
  lastStepNote,
  stopWaking,
} from '@svanschooten/ai-office-daemon/agents/worker/turn-state';

const ASLEEP = '9999-12-31T00:00:00.000Z';
const manager = { id: 'pm-1', name: 'Sam', projectId: 'p1' };

/** News that `deferrals` turns left undecided before this one. */
function news(
  id: string,
  deferrals: number,
  availableAt = '2026-01-01T00:00:00.000Z'
): StoredMessage {
  return { id, deferrals, availableAt } as StoredMessage;
}

function waiting(...ids: string[]): Map<string, Decision> {
  return new Map(ids.map(id => [id, { taskId: 'T1', waitsIn: 'blocked' }]));
}

describe('lastStepNote', () => {
  it('has a manager decide on what waits, and says nothing without any', () => {
    expect(lastStepNote(waiting('a'), [], false)).toContain(
      'T1 is still blocked'
    );
    expect(lastStepNote(new Map(), [], false)).toBeUndefined();
  });

  it('has a lead complete a project that is finished', () => {
    expect(lastStepNote(new Map(), [], true)).toContain('project_complete');
  });

  it('has a lead submit the plan the project waits for', () => {
    expect(lastStepNote(new Map(), [], false, true)).toContain('submit_plan');
  });
});

describe('howToDecide', () => {
  it("doesn't offer to hand back a task that can't go back again", () => {
    const blocked = { taskId: 'T1', waitsIn: 'blocked' } as const;
    expect(howToDecide(blocked)).toContain("status 'ready'");
    const text = howToDecide({ ...blocked, noHandBack: true });
    expect(text).not.toContain("status 'ready'");
    expect(text).toContain('task_assign');
  });
});

describe('stopWaking', () => {
  const last = MAX_UNDECIDED_TURNS - 1;

  it('lets the news come back until the limit', () => {
    expect(
      stopWaking([news('a', last - 1)], waiting('a'), manager, false)
    ).toEqual({ asleep: [], notices: [] });
  });

  it('tells the user once per task at the limit, with what to do', () => {
    const { asleep, notices } = stopWaking(
      [news('a', last), news('b', last), news('decided', last)],
      waiting('a', 'b'),
      manager,
      false
    );
    expect(asleep).toEqual([
      { id: 'a', counted: true },
      { id: 'b', counted: true },
    ]);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.markdown).toContain('T1 of project p1 is blocked');
    expect(notices[0]!.markdown).toContain(
      'ai-office message send worker:pm-1 "<text>" --project p1'
    );
  });

  it('does not tell the user again when the news came along', () => {
    expect(
      stopWaking([news('a', last + 1, ASLEEP)], waiting('a'), manager, false)
    ).toEqual({ asleep: [{ id: 'a', counted: true }], notices: [] });
  });

  it('tells the user about news that went past the limit before there was one', () => {
    expect(
      stopWaking([news('a', 40)], waiting('a'), manager, false).notices
    ).toHaveLength(1);
  });

  it('waits with the notice while the manager waits for an answer', () => {
    expect(stopWaking([news('a', last)], waiting('a'), manager, true)).toEqual({
      asleep: [{ id: 'a', counted: false }],
      notices: [],
    });
    // The answer came and it still decides nothing
    expect(
      stopWaking([news('a', last, ASLEEP)], waiting('a'), manager, false)
        .notices
    ).toHaveLength(1);
  });
});
