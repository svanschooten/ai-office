import { describe, it, expect } from 'vitest';
import { GlobalConfigSchema } from '../src/config/schemas';
import {
  choiceOf,
  notificationChoices,
  NOTIFICATION_WAYS,
  NotificationNews,
  notificationOf,
  summarize,
} from '../src/notifications';

describe('notifications', () => {
  it('leaves a kind unset without a choice, and reads an old switch', () => {
    const { notifications } = GlobalConfigSchema.parse({
      notifications: { kinds: { budgets: false }, ways: { sound: true } },
    });
    const standard = (of: Record<string, { standard: boolean }>) =>
      Object.fromEntries(Object.entries(of).map(([k, v]) => [k, v.standard]));
    expect(notifications).toEqual({
      kinds: { budgets: false },
      ways: { ...standard(NOTIFICATION_WAYS), sound: true },
    });
    expect(notificationChoices(notifications).choices).toMatchObject({
      budgets: 'none',
      approvals: 'all',
      other: 'none',
    });
  });

  it('tells several as one', () => {
    expect(summarize([{ text: 'One' }])).toBe('One');
    expect(summarize([{ text: 'One' }, { text: 'Two' }, { text: '3' }])).toBe(
      'One, and 2 more'
    );
  });

  it('reads a notice that says nothing, or nonsense, as another message', () => {
    const other = { kind: 'other', text: 'There is a message from the office' };
    expect(notificationOf(undefined)).toEqual(other);
    expect(notificationOf({ notify: { kind: 'toString', text: 'x' } })).toEqual(
      other
    );
    expect(
      notificationOf({ notify: { kind: 'budgets', text: 'Low' } })
    ).toEqual({ kind: 'budgets', text: 'Low' });
  });

  it('has news of what came since the last look, of kinds that were on', () => {
    const view = (ids: string[], on = true) =>
      ({
        kinds: { approvals: on },
        items: ids.map(id => ({ id, kind: 'approvals' })),
      }) as never;
    const news = new NotificationNews();
    const look = (now: never) => {
      const ids = news.of(now).map(({ id }) => id);
      news.seen(now);
      return ids;
    };
    expect(look(view(['a']))).toEqual([]);
    expect(look(view(['a', 'b']))).toEqual(['b']);
    expect(look(view([], false))).toEqual([]);
    expect(look(view(['a', 'b']))).toEqual([]);
    expect(look(view(['b']))).toEqual([]);
    expect(look(view(['a', 'b']))).toEqual(['a']);
    // Listed to be counted, and not told since its kind went to none
    expect(look(view(['a', 'b', 'c'], false))).toEqual([]);
  });
});

describe('how you are told of a kind', () => {
  const ways = (popup: boolean, sound: boolean) => ({ popup, sound });

  it('keeps what a switch and the ways did before 0.9.0', () => {
    for (const [popup, sound, choice] of [
      [true, true, 'all'],
      [true, false, 'popup'],
      [false, true, 'sound'],
      [false, false, 'none'],
    ] as const) {
      const before = { kinds: { budgets: true }, ways: ways(popup, sound) };
      expect(choiceOf('budgets', before)).toBe(choice);
      expect(choiceOf('answers', before)).toBe(choice);
      expect(choiceOf('gitignore', before)).toBe('none');
      expect(
        choiceOf('budgets', { ...before, kinds: { budgets: false } })
      ).toBe('none');
    }
  });

  it('takes a choice over the ways', () => {
    const now = notificationChoices({
      kinds: { budgets: 'sound', answers: 'none' },
      ways: ways(true, false),
    });
    expect(now.choices).toMatchObject({
      budgets: 'sound',
      answers: 'none',
      questions: 'popup',
    });
    expect(now.kinds).toMatchObject({ budgets: true, answers: false });
    expect(now.ways).toEqual({ popup: true, sound: true, title: true });
  });
});
