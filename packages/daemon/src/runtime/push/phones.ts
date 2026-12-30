/**
 * Telling a phone, or another browser, while the web UI is closed (ADR-039).
 * Each belongs to the browser session it was turned on in, and is told no
 * longer than that lasts.
 */
import {
  NotificationNews,
  summarize,
  type Notification,
  type NotificationView,
} from '@svanschooten/ai-office-core/notifications';
import type { SecretStore } from '@svanschooten/ai-office-core/config/secret-store';
import type { EventType } from '@svanschooten/ai-office-core/events';
import {
  NotFoundError,
  ValidationError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { newId } from '@svanschooten/ai-office-core/ids';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type {
  BrowserSession,
  ApiToken,
} from '@svanschooten/ai-office-core/auth';
import type {
  PhoneRepository,
  StoredPhone,
} from '../../store/repositories/phones';
import { encryptFor, OfficeKey, type BrowserKeys } from './web-push';

/**
 * The push services of Chrome and Edge, Firefox, Apple and Windows. The second
 * is for a Chrome that isn't the stable one, such as its beta:
 * https://github.com/chromium/chromium/blob/main/components/push_messaging/push_messaging_utils.cc
 */
export const PUSH_SERVICES = [
  'fcm.googleapis.com',
  'jmt17.google.com',
  '*.push.services.mozilla.com',
  '*.push.apple.com',
  '*.notify.windows.com',
] as const;

/** Whom a push service can ask about the office's software; nothing of the user. */
const CONTACT = 'https://github.com/svanschooten/ai-office';
/** How long a push service keeps one for a phone that is off. */
const KEEP_SECONDS = 24 * 60 * 60;
/** How long to gather, so that what comes together is told together. */
const GATHER_MS = 1000;
/** Waits before trying again, when a push service can't be reached. */
const RETRY_MS = [10_000, 60_000];
const MAX_TEXT = 300;

/** Posts to a push service, and returns the status: `tools/push-post.ts`, or a test's own. */
export type PushPost = (
  url: string,
  headers: Record<string, string>,
  body: Buffer
) => Promise<number>;

/** What a browser gives when notifications are turned on in it. */
export interface PhoneAddress extends BrowserKeys {
  endpoint: string;
}

/** A phone, with the sign-in that it is told for. */
export interface Phone {
  id: string;
  session: BrowserSession;
  token: ApiToken;
  createdAt: string;
}

export type Sent =
  | { sent: true }
  /** `again`: it may go better in a while. */
  | { sent: false; again: boolean; why: string };

/** What the service worker of the web UI reads (`clients/web/public/sw.js`). */
interface Payload {
  text: string;
  /** Where a tap goes; the inbox without one. */
  projectId?: string | undefined;
  /** One with the same tag takes the place of an earlier one. */
  tag: string;
  /** Shown even when the page is in use. */
  test?: true;
}

export interface PhonesOptions {
  store: PhoneRepository;
  secrets: Pick<SecretStore, 'webPushKey' | 'setWebPushKey'>;
  sessions: { list(): Promise<BrowserSession[]> };
  /** The tokens that work, by id. */
  tokens: { usable(): Promise<Map<string, ApiToken>> };
  /** What there is to tell now. */
  read: () => Promise<NotificationView>;
  post: PushPost;
  gatherMs?: number | undefined;
  retryMs?: readonly number[] | undefined;
}

/** What happens that can change what there is to tell. */
const TELLING =
  /^(project|team|staff|inbox|message|lesson|memory|connection|config)\./;

export class Phones {
  private readonly news = new NotificationNews();
  private timer: NodeJS.Timeout | undefined;
  /** One look at a time: two would tell the same twice. */
  private looking: Promise<void> = Promise.resolve();
  private readonly closing = new AbortController();

  constructor(private readonly options: PhonesOptions) {}

  /** The key browsers take notifications by; made when it is first asked for. */
  publicKey(): string {
    return this.key().publicKey;
  }

  private key(): OfficeKey {
    const { secrets } = this.options;
    const stored = secrets.webPushKey();
    if (stored !== undefined) return new OfficeKey(stored);
    const made = OfficeKey.create();
    secrets.setWebPushKey(made.secret);
    return made;
  }

  /** Those whose sign-in still holds. */
  async list(): Promise<Phone[]> {
    return (await this.live()).map(({ stored, session, token }) => ({
      id: stored.id,
      session,
      token,
      createdAt: stored.createdAt,
    }));
  }

  private async live() {
    const stored = await this.options.store.list();
    if (stored.length === 0) return [];
    const [sessions, tokens] = await Promise.all([
      this.options.sessions.list(),
      this.options.tokens.usable(),
    ]);
    const live = [];
    for (const phone of stored) {
      const session = sessions.find(s => s.id === phone.sessionId);
      const token = session && tokens.get(session.tokenId);
      if (token?.scopes.includes('read') === true) {
        live.push({ stored: phone, session: session!, token });
      } else {
        // Expired, or its token withdrawn: neither comes back
        await this.options.store.delete(phone.id);
      }
    }
    return live;
  }

  /** Tell the browser of this session from now on; what waits already is not told. */
  async add(sessionId: string, address: PhoneAddress): Promise<void> {
    checkAddress(address);
    // Before it is there: else the first thing to tell would pass for old
    await this.look(true);
    await this.options.store.put({
      id: newId(),
      sessionId,
      ...address,
      createdAt: new Date().toISOString(),
    });
  }

  remove(id: string): Promise<boolean> {
    return this.options.store.delete(id);
  }

  async test(id: string): Promise<Sent> {
    const found = (await this.live()).find(({ stored }) => stored.id === id);
    if (found === undefined) throw new NotFoundError('Phone', id);
    return this.send(found.stored, {
      text: 'Test: this phone hears from your office',
      tag: 'test',
      test: true,
    });
  }

  /** Something happened: look soon, together with what comes with it. */
  happened(type: EventType): void {
    if (!TELLING.test(type) || this.closing.signal.aborted) return;
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      void this.look();
    }, this.options.gatherMs ?? GATHER_MS);
  }

  /**
   * Tell what is new since the last look; the first only sees what is there.
   * Without phones it does nothing, unless one is about to come.
   */
  look(oneComes = false): Promise<void> {
    this.looking = this.looking
      .then(() => this.tell(oneComes))
      .catch(error =>
        Logger.warn('Could not tell your phone', { error: errorMessage(error) })
      );
    return this.looking;
  }

  private async tell(oneComes: boolean): Promise<void> {
    if (this.closing.signal.aborted) return;
    const phones = await this.live();
    if (phones.length === 0 && !oneComes) return;
    const now = await this.options.read();
    const news = this.news.of(now);
    this.news.seen(now);
    for (const { stored, token } of phones) {
      const { projects } = token;
      const mine = news.filter(
        ({ projectId }) =>
          projects === undefined || projects.includes(projectId ?? '')
      );
      // Not waited for: one that can't be reached holds up nobody else
      if (mine.length > 0) void this.deliver(stored, payloadOf(mine));
    }
  }

  private async deliver(phone: StoredPhone, payload: Payload): Promise<void> {
    const { signal } = this.closing;
    const waits = this.options.retryMs ?? RETRY_MS;
    try {
      for (let tried = 0; ; tried++) {
        const result = await this.send(phone, payload);
        if (result.sent) return;
        const wait = result.again ? waits[tried] : undefined;
        if (wait === undefined) {
          Logger.warn('A phone was not told', { why: result.why });
          return;
        }
        await pause(wait, signal);
        // Turned off or signed out meanwhile
        const phones = signal.aborted ? [] : await this.live();
        if (!phones.some(({ stored }) => stored.id === phone.id)) return;
      }
    } catch (error) {
      if (signal.aborted) return;
      Logger.warn('A phone was not told', { why: errorMessage(error) });
    }
  }

  private async send(phone: StoredPhone, payload: Payload): Promise<Sent> {
    const service = new URL(phone.endpoint).hostname;
    let status: number;
    try {
      status = await this.options.post(
        phone.endpoint,
        {
          'Content-Type': 'application/octet-stream',
          'Content-Encoding': 'aes128gcm',
          TTL: String(KEEP_SECONDS),
          Urgency: 'high',
          Authorization: this.key().authorization(phone.endpoint, CONTACT),
        },
        encryptFor(phone, JSON.stringify(payload))
      );
    } catch {
      // Not what went wrong: it may have the address
      return {
        sent: false,
        again: true,
        why: `${service} could not be reached`,
      };
    }
    if (status >= 200 && status < 300) return { sent: true };
    const gone = status === 404 || status === 410;
    if (gone) await this.options.store.delete(phone.id);
    return {
      sent: false,
      again: status === 429 || status >= 500,
      why: gone
        ? `${service} no longer knows this phone, so it was removed: turn notifications on again there`
        : `${service} refused it (HTTP ${status}): turn notifications off and on again on the phone`,
    };
  }

  close(): void {
    clearTimeout(this.timer);
    this.closing.abort();
  }
}

function payloadOf(news: readonly Notification[]): Payload {
  const [first] = news;
  return {
    text: summarize(news).slice(0, MAX_TEXT),
    projectId: news.length === 1 ? first?.projectId : undefined,
    tag: first!.id,
  };
}

/** Refuse an address that is not of a known push service, or keys that are none. */
function checkAddress({ endpoint, ...keys }: PhoneAddress): void {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new ValidationError('endpoint', 'is not an address');
  }
  const known = PUSH_SERVICES.some(service =>
    service.startsWith('*.')
      ? url.hostname.endsWith(service.slice(1))
      : url.hostname === service
  );
  if (
    !known ||
    url.protocol !== 'https:' ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== ''
  ) {
    throw new ValidationError(
      'endpoint',
      `the office sends only to the push services of Google, Mozilla, Apple and Microsoft, not to ${url.host}`
    );
  }
  try {
    encryptFor(keys, '');
  } catch {
    throw new ValidationError('keys', 'are not those of a browser');
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(done, ms);
    timer.unref();
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done);
  });
}
