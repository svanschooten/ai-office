/**
 * What you are told of without looking at the office: which kinds there are,
 * and in which ways a client can tell them. The office decides what is one;
 * the clients only show it.
 */

/** Each has a choice in the settings; `standard` is whether it is told at first. */
export const NOTIFICATION_KINDS = {
  approvals: {
    standard: true,
    description: 'A team, a plan or extra staff that waits for your approval',
    example: 'The plan of Website waits for your approval',
  },
  questions: {
    standard: true,
    description: 'A question, or a decision that only you can make',
    example: 'Kai has a question about Website',
  },
  answers: {
    standard: true,
    description: 'An answer to a message of yours',
    example: 'Kai answered your message about Website',
  },
  budgets: {
    standard: true,
    description: 'A budget that runs low or ran out',
    example: 'The budget of Website ran out',
  },
  problems: {
    standard: true,
    description:
      'Work that stands still until you look, such as a backend that is gone or a task that is stuck',
    example: 'Website has made no progress for a while',
  },
  finished: {
    standard: true,
    description: 'A project that is completed',
    example: 'Website is completed',
  },
  checkpoints: {
    standard: true,
    description:
      'A checkpoint that you only want to be told of; one that waits for you is an approval',
    example: 'Website reached a checkpoint',
  },
  gitignore: {
    standard: false,
    description:
      'A change to .gitignore by a team, as it hides files from the changes and the save points; none also leaves it out of the inbox',
    example: 'A .gitignore of Website changed',
  },
  other: {
    standard: false,
    description:
      'What can wait, such as lessons to look at or settings that need a restart',
    example: 'There are new lessons from Website',
  },
} as const satisfies Record<
  string,
  { standard: boolean; description: string; example: string }
>;

export type NotificationKind = keyof typeof NOTIFICATION_KINDS;

/**
 * The switches for every kind at once, from before 0.9.0. A kind without a
 * choice of its own is told by these; `title` does nothing any more.
 */
export const NOTIFICATION_WAYS = {
  popup: {
    standard: true,
    description: 'From before 0.9.0: a popup, for a kind without a choice',
  },
  sound: {
    standard: false,
    description: 'From before 0.9.0: a sound, for a kind without a choice',
  },
  title: {
    standard: true,
    description: 'From before 0.9.0: does nothing, the title always counts',
  },
} as const satisfies Record<string, { standard: boolean; description: string }>;

export type NotificationWay = keyof typeof NOTIFICATION_WAYS;

const idsOf = <T extends string>(of: Record<T, unknown>) =>
  Object.keys(of) as [T, ...T[]];

export const NOTIFICATION_KIND_IDS = idsOf(NOTIFICATION_KINDS);
export const NOTIFICATION_WAY_IDS = idsOf(NOTIFICATION_WAYS);

/**
 * How you are told of a kind; `all` is a popup and a sound. One on `none` is
 * still counted in the title.
 */
export const NOTIFICATION_CHOICES = ['all', 'popup', 'sound', 'none'] as const;

export type NotificationChoice = (typeof NOTIFICATION_CHOICES)[number];

/** As the settings have them; a switch is what an older version wrote. */
export interface NotificationSettingsLike {
  kinds: Partial<
    Record<NotificationKind, NotificationChoice | boolean | undefined>
  >;
  ways: Record<'popup' | 'sound', boolean>;
}

export const popsUp = (choice: NotificationChoice) =>
  choice === 'all' || choice === 'popup';
export const sounds = (choice: NotificationChoice) =>
  choice === 'all' || choice === 'sound';

export function choiceOf(
  kind: NotificationKind,
  { kinds, ways }: NotificationSettingsLike
): NotificationChoice {
  const set = kinds[kind] ?? NOTIFICATION_KINDS[kind].standard;
  if (typeof set === 'string') return set;
  if (!set) return 'none';
  if (ways.popup) return ways.sound ? 'all' : 'popup';
  return ways.sound ? 'sound' : 'none';
}

/**
 * What the office says of its settings. `kinds` and `ways` are for a client
 * from before 0.9.0, which knows switches only.
 */
export function notificationChoices(settings: NotificationSettingsLike) {
  const choices = Object.fromEntries(
    NOTIFICATION_KIND_IDS.map(kind => [kind, choiceOf(kind, settings)])
  ) as Record<NotificationKind, NotificationChoice>;
  return {
    choices,
    kinds: Object.fromEntries(
      NOTIFICATION_KIND_IDS.map(kind => [kind, choices[kind] !== 'none'])
    ) as Record<NotificationKind, boolean>,
    ways: {
      popup: Object.values(choices).some(popsUp),
      sound: Object.values(choices).some(sounds),
      title: true,
    },
  };
}

/**
 * What a notice says when it is told: the project and what is asked, never
 * what is in it, as others may see the screen.
 */
export interface NotificationText {
  kind: NotificationKind;
  text: string;
}

/** Something to tell, until it is dealt with. */
export interface Notification extends NotificationText {
  /** The same for as long as it waits. */
  id: string;
  projectId?: string | undefined;
  createdAt: string;
}

/** What a message in the inbox is told as; `other` when it doesn't say. */
export function notificationOf(
  metadata: Record<string, unknown> | undefined
): NotificationText {
  const given = metadata?.['notify'] as Partial<NotificationText> | undefined;
  return typeof given?.text === 'string' &&
    given.kind !== undefined &&
    Object.hasOwn(NOTIFICATION_KINDS, given.kind)
    ? { kind: given.kind, text: given.text }
    : { kind: 'other', text: 'There is a message from the office' };
}

/** Several at once are told as one. */
export function summarize(
  notifications: readonly Pick<Notification, 'text'>[]
): string {
  const [first] = notifications;
  if (first === undefined) return '';
  const more = notifications.length - 1;
  return more === 0 ? first.text : `${first.text}, and ${more} more`;
}

/** What waits at one time; `kinds` says which of them are not on none. */
export interface NotificationView {
  kinds: Record<NotificationKind, boolean>;
  items: readonly Notification[];
}

/**
 * What is new since the last look. What waited at the first look is not news,
 * nor what waited when its kind was switched on; one that went and comes back
 * is.
 */
export class NotificationNews {
  private last: { ids: Set<string>; kinds: NotificationView['kinds'] } | null =
    null;

  of({ items, kinds }: NotificationView): Notification[] {
    const { last } = this;
    if (last === null) return [];
    return items.filter(
      ({ id, kind }) => !last.ids.has(id) && last.kinds[kind] && kinds[kind]
    );
  }

  seen({ items, kinds }: NotificationView): void {
    this.last = {
      ids: new Set(items.map(({ id }) => id)),
      // A copy: the office changes its settings in place
      kinds: { ...kinds },
    };
  }
}
