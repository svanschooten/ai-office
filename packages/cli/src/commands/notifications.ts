/**
 * `notifications`: what you are told of and how, a test of each kind, and the
 * watching behind `inbox --watch --notify`.
 */
import { Command } from 'commander';
import chalk from 'chalk';
import {
  choiceOf,
  NOTIFICATION_CHOICES,
  NOTIFICATION_KIND_IDS,
  NOTIFICATION_KINDS,
  NotificationNews,
  popsUp,
  sounds,
  summarize,
  type NotificationChoice,
  type NotificationKind,
} from '@svanschooten/ai-office-core/notifications';
import { NotFoundError } from '@svanschooten/ai-office-core/errors';
import {
  allPages,
  ApiRequestError,
  type Notifications,
  type Phone,
} from '../api/client';
import { Outcome, Runner } from '../action';
import { CommandContext } from '../context';
import { EXIT, UsageError } from '../errors';
import { Notifier, type Told } from '../notifier';
import { webState } from '../web-server';

type Choices = Record<NotificationKind, NotificationChoice>;

const isKind = (name: string): name is NotificationKind =>
  Object.hasOwn(NOTIFICATION_KINDS, name);
const isChoice = (name: string): name is NotificationChoice =>
  (NOTIFICATION_CHOICES as readonly string[]).includes(name);

const KINDS = NOTIFICATION_KIND_IDS.join(', ');
const CHOICES = NOTIFICATION_CHOICES.join(', ');

/** An office from before 0.9.0 says switches only. */
const choicesOf = (said: Pick<Notifications, 'kinds' | 'ways'>): Choices =>
  (said as Partial<Notifications>).choices ??
  (Object.fromEntries(
    NOTIFICATION_KIND_IDS.map(id => [id, choiceOf(id, said)])
  ) as Choices);

function describe(choices: Choices): string[] {
  return [
    chalk.bold('What you are told of, and how'),
    ...NOTIFICATION_KIND_IDS.map(id => {
      const colour = choices[id] === 'none' ? chalk.gray : chalk.green;
      return `  ${colour(choices[id].padEnd(5))}  ${id.padEnd(11)} ${NOTIFICATION_KINDS[id].description}`;
    }),
    '',
    'none is no popup, sound or phone. The title of the terminal or the tab counts all that waits.',
  ];
}

const hints = [
  'Change with: ai-office notifications set <kind> all|popup|sound|none',
  'Try with: ai-office notifications test <kind>',
  'Be told with: ai-office inbox --watch --notify',
];

const phonesOf = ({ client }: CommandContext) =>
  allPages(query => client.getNotificationsPhones(query));

/** One line per phone. */
function describePhone(phone: Phone): string {
  const at = (time: string) => new Date(time).toLocaleString();
  return [
    phone.id,
    phone.browser,
    `token ${phone.token}`,
    `since ${at(phone.createdAt)}`,
    `${phone.remembered ? 'until' : 'only until'} ${at(phone.expiresAt)}${phone.remembered ? ', or longer if it is used' : ''}`,
  ].join('  ');
}

const NO_PHONES =
  'No phone is told while the web UI is closed. Turn it on in the web UI on the phone itself, with the bell.';

async function show(context: CommandContext): Promise<Outcome> {
  const said = await context.client.getNotifications();
  const choices = choicesOf(said);
  const { kinds, ways } = said;
  // An older office has none, and seeing them takes an admin token
  const phones = await phonesOf(context).catch((error: unknown) => {
    const { status } = error as Partial<ApiRequestError>;
    if (status === 403 || status === 404) return undefined;
    throw error;
  });
  return {
    data: { choices, kinds, ways, phones },
    text: [
      ...describe(choices),
      ...(phones === undefined
        ? []
        : [
            '',
            chalk.bold('Phones'),
            ...(phones.length === 0
              ? [NO_PHONES]
              : phones.map(describePhone)
            ).map(line => `  ${line}`),
          ]),
      ...(context.options.quiet === true ? [] : ['', ...hints]),
    ],
  };
}

/** What to say instead of a switch that went. */
const GONE: Record<string, string> = {
  popup:
    '`popup` is no longer a switch of its own. Choose it per kind: `ai-office notifications set <kind|all> popup` (or `all`, with a sound)',
  sound:
    '`sound` is no longer a switch of its own. Choose it per kind: `ai-office notifications set <kind|all> sound` (or `all`, with a popup)',
  title:
    'The count in the title is always on; there is no switch for it any more',
};

function checkKinds(names: readonly string[]): void {
  const gone = names.find(name => Object.hasOwn(GONE, name));
  if (gone !== undefined) throw new UsageError(GONE[gone]!);
  const unknown = names.filter(name => !isKind(name) && name !== 'all');
  if (unknown.length > 0) {
    throw new UsageError(
      `Unknown: ${unknown.join(', ')}. Choose from ${KINDS}, or all for every kind`
    );
  }
}

async function choose(
  context: CommandContext,
  names: readonly string[],
  choice: NotificationChoice
): Promise<Outcome & { text: string[] }> {
  checkKinds(names);
  const ids = names.includes('all')
    ? NOTIFICATION_KIND_IDS
    : names.filter(isKind);
  const { settings } = await context.client.patchSettings({
    notifications: {
      kinds: Object.fromEntries(ids.map(id => [id, choice])),
    },
  });
  const { kinds, ways } = settings.notifications;
  const choices = Object.fromEntries(
    NOTIFICATION_KIND_IDS.map(id => [id, choiceOf(id, { kinds, ways })])
  ) as Choices;
  return { data: { choices }, text: describe(choices) };
}

async function set(
  context: CommandContext,
  kind: string,
  choice: string
): Promise<Outcome> {
  checkKinds([kind]);
  if (!isChoice(choice)) {
    throw new UsageError(`Unknown: ${choice}. Choose from ${CHOICES}`);
  }
  return choose(context, [kind], choice);
}

const notifierOf = ({ environment: { env, io } }: CommandContext) =>
  new Notifier({ env, control: io.control });

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>(resolve => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done);
    if (signal.aborted) done();
  });

async function test(
  context: CommandContext,
  name = 'approvals'
): Promise<Outcome> {
  if (!isKind(name)) {
    throw new UsageError(
      Object.hasOwn(GONE, name)
        ? `A test is of a kind, which is told in the way it has: ai-office notifications test <kind>. Kinds: ${KINDS}`
        : `Unknown: ${name}. Kinds to test: ${KINDS}`
    );
  }
  const choice = choicesOf(await context.client.getNotifications())[name];
  if (choice === 'none') {
    return {
      data: [],
      text: `${name} is on none: no popup or sound, though it still counts in the title. Choose with: ai-office notifications set ${name} all|popup|sound`,
    };
  }
  const told: Told[] = await notifierOf(context).tell(
    { text: `Test: ${NOTIFICATION_KINDS[name].example}` },
    { popup: popsUp(choice), sound: sounds(choice) }
  );
  return {
    data: told,
    text: [
      ...told.map(t =>
        t.ok
          ? `${chalk.green('sent')}    ${t.way.padEnd(7)}${t.how}`
          : `${chalk.red('failed')}  ${t.way.padEnd(7)}${t.why}`
      ),
      ...(told.some(t => t.ok)
        ? [
            'Not seen or heard? Look at the settings of your computer and terminal for notifications, do-not-disturb and the bell.',
          ]
        : []),
    ],
    exitCode: told.every(t => t.ok) ? EXIT.ok : EXIT.usage,
  };
}

/** How long to gather, so that what comes together is told together. */
const GATHER_MS = 1000;

/** Tells what is new each time it looks; what waited before is only counted. */
export class NotificationWatch {
  private readonly news = new NotificationNews();
  private readonly notifier: Notifier;
  private readonly failed = new Set<string>();

  constructor(
    private readonly context: CommandContext,
    private readonly gatherMs = GATHER_MS
  ) {
    this.notifier = notifierOf(context);
  }

  private async read(): Promise<Notifications> {
    const found = await this.context.client.getNotifications();
    const { project } = this.context.options;
    return project === undefined
      ? found
      : { ...found, items: found.items.filter(i => i.projectId === project) };
  }

  async look(): Promise<void> {
    let now = await this.read();
    if (this.news.of(now).length > 0) {
      await pause(this.gatherMs, this.context.interrupted);
      now = await this.read();
    }
    const news = this.news.of(now);
    this.news.seen(now);
    this.report([this.notifier.title(now.items.length)]);
    if (news.length === 0) return;
    const choices = choicesOf(now);
    // A popup says only what is told by popup; one sound is enough for all
    const shown = news.filter(({ kind }) => popsUp(choices[kind]));
    const sound = news.some(({ kind }) => sounds(choices[kind]));
    if (shown.length === 0 && !sound) return;
    const named = shown.length > 0 ? shown : news;
    this.report(
      await this.notifier.tell(
        { text: summarize(named), url: await this.pageOf(named) },
        { popup: shown.length > 0, sound }
      )
    );
  }

  /** Where to deal with them, if this machine's web UI runs. */
  private async pageOf(
    news: readonly { projectId?: string | undefined }[]
  ): Promise<string | undefined> {
    if (!this.context.client.isLocal) return undefined;
    const web = await webState(this.context.home).catch(() => undefined);
    if (web?.running !== true) return undefined;
    const [{ projectId } = {}] = news;
    const page =
      news.length === 1 && projectId !== undefined
        ? `/projects/${encodeURIComponent(projectId)}`
        : '/inbox';
    return `${web.url}${page}`;
  }

  /** Say what doesn't work, once: the watching goes on. */
  private report(told: readonly Told[]): void {
    for (const t of told) {
      if (t.ok || this.failed.has(t.way)) continue;
      this.failed.add(t.way);
      this.context.notice(`No ${t.way}: ${t.why}`);
    }
  }

  close(): void {
    this.notifier.close();
  }
}

async function listPhones(context: CommandContext): Promise<Outcome> {
  const phones = await phonesOf(context);
  return {
    data: phones,
    text: phones.length === 0 ? NO_PHONES : phones.map(describePhone),
  };
}

async function testPhone(
  context: CommandContext,
  id: string
): Promise<Outcome> {
  const result = await context.client.postNotificationsPhonesByIdTest(id);
  return {
    data: result,
    text: result.sent
      ? `${chalk.green('sent')}    Its push service took it. Not seen on the phone? Look at its settings for notifications of the browser and do-not-disturb.`
      : `${chalk.red('failed')}  ${result.why ?? ''}`,
    exitCode: result.sent ? EXIT.ok : EXIT.usage,
  };
}

async function removePhone(
  context: CommandContext,
  id: string
): Promise<Outcome> {
  const found = (await phonesOf(context)).find(phone => phone.id === id);
  if (found === undefined) throw new NotFoundError('Phone', id);
  context.print(describePhone(found));
  return context.ifConfirmed(`stop telling ${found.browser}`, async () => ({
    data: await context.client.deleteNotificationsPhonesById(id),
    text: chalk.green(
      'It is no longer told. It is still signed in: see `ai-office session`.'
    ),
  }));
}

export function registerNotificationCommands(program: Command, run: Runner) {
  const notifications = program
    .command('notifications')
    .description('What you are told of while you look elsewhere, and how')
    .action(run.action(show));

  notifications
    .command('show')
    .description('Show how you are told of each kind')
    .action(run.action(show));

  notifications
    .command('set <kind> <choice>')
    .description(
      `Choose how you are told of a kind, or of all: ${CHOICES} (all is a popup and a sound; none is still counted in the title)`
    )
    .action(run.action(set));

  for (const on of [true, false]) {
    notifications
      .command(on ? 'on' : 'off')
      .description(
        on
          ? 'Set kinds of notifications to all'
          : 'Set kinds of notifications to none; they are still counted'
      )
      .argument('<kinds...>', `Any of ${KINDS}, or all`)
      .action(
        run.action(async (context: CommandContext, names: string[]) => {
          const done = await choose(context, names, on ? 'all' : 'none');
          // `on` used to give a popup alone
          return on
            ? { ...done, text: ['on: popup and sound', ...done.text] }
            : done;
        })
      );
  }

  notifications
    .command('test')
    .description('Tell an example of a kind, in the way it has')
    .argument('[kind]', `One of ${KINDS}; approvals by default`)
    .action(run.action(test));

  const phone = notifications
    .command('phone')
    .description('The phones that are told while the web UI is closed');
  phone.command('list').description('List them').action(run.action(listPhones));
  phone
    .command('test <id>')
    .description('Send one a test notification')
    .action(run.action(testPhone));
  phone
    .command('remove <id>')
    .description('No longer tell one; it stays signed in')
    .action(run.action(removePhone));
}
