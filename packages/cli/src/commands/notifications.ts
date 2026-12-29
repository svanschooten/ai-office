/**
 * `notifications`: what you are told of and how, a test of each way, and the
 * watching behind `inbox --watch --notify`.
 */
import { Command, Option } from 'commander';
import chalk from 'chalk';
import {
  NOTIFICATION_KIND_IDS,
  NOTIFICATION_KINDS,
  NOTIFICATION_WAY_IDS,
  NOTIFICATION_WAYS,
  summarize,
  type NotificationKind,
  type NotificationWay,
} from '@svanschooten/ai-office-core/notifications';
import type { Notifications } from '../api/client';
import { Outcome, Runner } from '../action';
import { CommandContext } from '../context';
import { EXIT, UsageError } from '../errors';
import { Notifier, type Told } from '../notifier';
import { webState } from '../web-server';

type Settings = Pick<Notifications, 'kinds' | 'ways'>;

const isKind = (name: string): name is NotificationKind =>
  Object.hasOwn(NOTIFICATION_KINDS, name);
const isWay = (name: string): name is NotificationWay =>
  Object.hasOwn(NOTIFICATION_WAYS, name);

const NAMES = [...NOTIFICATION_KIND_IDS, ...NOTIFICATION_WAY_IDS].join(', ');

function describe({ kinds, ways }: Settings): string[] {
  const line = (id: string, on: boolean, description: string) =>
    `  ${on ? chalk.green('on ') : chalk.gray('off')}  ${id.padEnd(10)} ${description}`;
  return [
    chalk.bold('What you are told of'),
    ...NOTIFICATION_KIND_IDS.map(id =>
      line(id, kinds[id], NOTIFICATION_KINDS[id].description)
    ),
    '',
    chalk.bold('How'),
    ...NOTIFICATION_WAY_IDS.map(id =>
      line(id, ways[id], NOTIFICATION_WAYS[id].description)
    ),
  ];
}

const hints = [
  'Change with: ai-office notifications on|off <name...>',
  'Try with: ai-office notifications test',
  'Be told with: ai-office inbox --watch --notify',
];

async function show(context: CommandContext): Promise<Outcome> {
  const { kinds, ways } = await context.client.getNotifications();
  return {
    data: { kinds, ways },
    text: [
      ...describe({ kinds, ways }),
      ...(context.options.quiet === true ? [] : ['', ...hints]),
    ],
  };
}

const switchTo =
  (on: boolean) =>
  async (context: CommandContext, names: string[]): Promise<Outcome> => {
    const unknown = names.filter(name => !isKind(name) && !isWay(name));
    if (unknown.length > 0) {
      throw new UsageError(
        `Unknown: ${unknown.join(', ')}. Choose from ${NAMES}`
      );
    }
    const all = (ids: readonly string[]) =>
      Object.fromEntries(ids.map(id => [id, on]));
    const { settings } = await context.client.patchSettings({
      notifications: {
        kinds: all(names.filter(isKind)),
        ways: all(names.filter(isWay)),
      },
    });
    const { kinds, ways } = settings.notifications;
    return { data: { kinds, ways }, text: describe({ kinds, ways }) };
  };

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

/** How long the title of a test stays. */
const TITLE_MS = 4000;

async function test(
  context: CommandContext,
  names: string[],
  { kind }: { kind: NotificationKind }
): Promise<Outcome> {
  const unknown = names.filter(name => !isWay(name));
  if (unknown.length > 0) {
    throw new UsageError(
      `Unknown: ${unknown.join(', ')}. Ways to test: ${NOTIFICATION_WAY_IDS.join(', ')}`
    );
  }
  const asked = names.length === 0 ? NOTIFICATION_WAY_IDS : names;
  const notifier = notifierOf(context);
  const told: Told[] = await notifier.tell(
    { text: `Test: ${NOTIFICATION_KINDS[kind].example}` },
    { popup: asked.includes('popup'), sound: asked.includes('sound') }
  );
  if (asked.includes('title')) {
    const title = notifier.title(3);
    told.push(title);
    if (title.ok) {
      context.notice(`Look at the title of the terminal: it says (3) now.`);
      await pause(TITLE_MS, context.interrupted);
    }
    notifier.close();
  }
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

/**
 * Tells what is new each time it looks. What waited at the first look is not
 * news: that is only counted, and so is what waited when its kind was
 * switched on.
 */
export class NotificationWatch {
  private known: Set<string> | undefined;
  /** Which kinds the last look could see. */
  private kinds: Settings['kinds'] | undefined;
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
    const isNew = ({ id, kind }: Notifications['items'][number]) =>
      this.known?.has(id) === false && this.kinds?.[kind] === true;
    if (now.items.some(isNew)) {
      await pause(this.gatherMs, this.context.interrupted);
      now = await this.read();
    }
    const { items, ways } = now;
    const news = items.filter(isNew);
    // One that went and comes back is news again
    this.known = new Set(items.map(({ id }) => id));
    this.kinds = now.kinds;
    if (ways.title) this.report([this.notifier.title(items.length)]);
    else this.notifier.close();
    if (news.length === 0 || !(ways.popup || ways.sound)) return;
    this.report(
      await this.notifier.tell(
        { text: summarize(news), url: await this.pageOf(news) },
        ways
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

export function registerNotificationCommands(program: Command, run: Runner) {
  const notifications = program
    .command('notifications')
    .description('What you are told of while you look elsewhere, and how')
    .action(run.action(show));

  notifications
    .command('show')
    .description('Show which kinds and ways are on')
    .action(run.action(show));

  for (const on of [true, false]) {
    notifications
      .command(on ? 'on' : 'off')
      .description(
        `Switch kinds of notifications, or ways to tell them, ${on ? 'on' : 'off'}`
      )
      .argument('<names...>', `Any of ${NAMES}`)
      .action(run.action(switchTo(on)));
  }

  notifications
    .command('test')
    .description('Try the ways to tell you, on or not')
    .argument(
      '[ways...]',
      `Any of ${NOTIFICATION_WAY_IDS.join(', ')}; all by default`
    )
    .addOption(
      new Option('--kind <kind>', 'Show an example of this kind')
        .choices(NOTIFICATION_KIND_IDS)
        .default('approvals')
    )
    .action(run.action(test));
}
