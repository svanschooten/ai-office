import { describe, it, expect } from 'vitest';
import { GlobalConfigSchema } from '../src/config/schemas';
import {
  NOTIFICATION_KINDS,
  NOTIFICATION_WAYS,
  NotificationNews,
  notificationOf,
  summarize,
} from '../src/notifications';

describe('notifications', () => {
  it('has a switch for each kind and way, on or off as they say', () => {
    const { notifications } = GlobalConfigSchema.parse({
      notifications: { kinds: { budgets: false }, ways: { sound: true } },
    });
    const standard = (of: Record<string, { standard: boolean }>) =>
      Object.fromEntries(Object.entries(of).map(([k, v]) => [k, v.standard]));
    expect(notifications).toEqual({
      kinds: { ...standard(NOTIFICATION_KINDS), budgets: false },
      ways: { ...standard(NOTIFICATION_WAYS), sound: true },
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
  });
});
