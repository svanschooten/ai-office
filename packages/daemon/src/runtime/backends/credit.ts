/**
 * What credit is left at the provider of a backend. Asked with the key the
 * office has, at the backend's own address, and only when somebody looks.
 * What each provider tells is in docs/archive/tickets/29-credit-left.md.
 */
import { z } from 'zod';
import { NotFoundError } from '@svanschooten/ai-office-core/errors';
import type { BackendConfig } from '@svanschooten/ai-office-core/config/backends';
import {
  DEFAULT_URLS,
  isLocalServer,
} from '@svanschooten/ai-office-core/config/providers';
import { resolveApiKey } from '@svanschooten/ai-office-core/config/secrets';
import { nonEmpty } from '@svanschooten/ai-office-core/text';
import type { BackendLookup } from './backend-service';

export interface CreditAmount {
  amount: number;
  /** `USD`, or what else the provider counts in. */
  unit: string;
  /** Which credit it is, where there is more than one. */
  note?: string | undefined;
}

/** Why the office can't tell, and what would. */
interface Untold {
  why: string;
  /** What another key would tell, and what else it could do. */
  other_key?: string | undefined;
  links?: { text: string; url: string }[] | undefined;
}

export interface BackendCredit extends Partial<Untold> {
  /**
   * `told`: with `amounts`; `unread`: the provider tells, but it was never
   * read; `other_key`: not with this key; `not_told`: not at all.
   */
  state: 'told' | 'unread' | 'other_key' | 'not_told';
  amounts?: CreditAmount[] | undefined;
  read_at?: string | undefined;
  /** Why the last reading failed. */
  problem?: string | undefined;
  /** When to ask the office again; without it, nothing will change. */
  next_seconds?: number | undefined;
}

/** How long a reading holds, however many look. */
const HOLDS_MS = 5 * 60_000;
/** How soon the button reads again. */
const AT_LEAST_MS = 10_000;
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1_000_000;
/** How long the last amount is held back for a new one. */
const PATIENCE_MS = 3000;

/** Some send a number as text, to keep all its digits. */
const Amount = z
  .union([z.number(), z.string().regex(/^-?\d+(\.\d+)?$/)])
  .transform(Number)
  // Text can have more digits than a number
  .pipe(z.number());

interface Teller {
  name: string;
  path: string;
  /** The amounts in its answer; throws when it is another answer. */
  read: (answer: unknown) => CreditAmount[];
  /** Said when it answers 403, where that means the key may not ask. */
  forbidden?: Untold | undefined;
}

const VeniceAnswer = z.object({
  data: z.object({
    balances: z.object({
      USD: Amount.nullish(),
      DIEM: Amount.nullish(),
      BUNDLED_CREDITS: Amount.nullish(),
    }),
  }),
});
const OpenRouterAnswer = z.object({
  data: z.object({ total_credits: Amount, total_usage: Amount }),
});

/** The providers that tell, by the host of their API. */
const TELLERS: Readonly<Record<string, Teller>> = {
  'api.venice.ai': {
    name: 'Venice',
    path: '/api/v1/api_keys/rate_limits',
    read: answer => {
      const { USD, DIEM, BUNDLED_CREDITS } =
        VeniceAnswer.parse(answer).data.balances;
      const told = [
        { amount: USD, unit: 'USD' },
        { amount: DIEM, unit: 'DIEM', note: 'for today' },
        { amount: BUNDLED_CREDITS, unit: 'USD', note: 'from your plan' },
      ].flatMap(({ amount, ...of }) =>
        amount === undefined || amount === null ? [] : [{ amount, ...of }]
      );
      if (told.length === 0) throw new Error('no balance');
      return told.filter((a, i) => i === 0 || a.amount !== 0);
    },
  },
  'openrouter.ai': {
    name: 'OpenRouter',
    path: '/api/v1/credits',
    read: answer => {
      const { total_credits, total_usage } =
        OpenRouterAnswer.parse(answer).data;
      return [{ amount: total_credits - total_usage, unit: 'USD' }];
    },
    forbidden: {
      why: "OpenRouter doesn't tell it with this key. For an organization it wants a key that one of its admins made.",
      other_key:
        "An ordinary key made by an admin calls models as this one does, and also shows the organization's credit. A management key tells it too, but can also make and remove keys and manage members, and can't call models: don't give the office one.",
      links: [
        {
          text: 'What the key needs',
          url: 'https://openrouter.ai/docs/api-reference/credits/get-credits',
        },
        { text: 'Your credit', url: 'https://openrouter.ai/settings/credits' },
      ],
    },
  },
};

/** Those that only tell what was spent, and to another key. */
const WITH_OTHER_KEY: Readonly<Record<string, Untold>> = {
  'api.anthropic.com': {
    why: "Anthropic doesn't tell what is left. With an admin key it tells what you spent per day.",
    other_key:
      "An admin key can also manage the members, workspaces and API keys of your organization, and its rights can't be limited. It can't call models. The office doesn't need one, and has no place for it.",
    links: [
      {
        text: 'See your credit',
        url: 'https://platform.claude.com/spending/billing',
      },
      {
        text: 'About admin keys',
        url: 'https://platform.claude.com/docs/en/manage-claude/admin-api-keys',
      },
    ],
  },
  'api.openai.com': {
    why: "OpenAI doesn't tell what is left. With an admin key it tells what you spent per day.",
    other_key:
      "An admin key can also manage the users, projects and API keys of your organization. It can't call models. The office doesn't need one, and has no place for it.",
    links: [
      {
        text: 'See your credit',
        url: 'https://platform.openai.com/account/billing',
      },
      {
        text: 'About admin keys',
        url: 'https://developers.openai.com/api/docs/guides/admin-apis',
      },
    ],
  },
};

interface Reading {
  /** The address and key it was read with: another account, another credit. */
  of: string;
  running?: Promise<void> | undefined;
  /** When it was last tried, by the clock that only goes forward. */
  triedAt?: number | undefined;
  amounts?: CreditAmount[] | undefined;
  readAt?: string | undefined;
  problem?: string | undefined;
  forbidden?: boolean | undefined;
}

export class CreditReader {
  /** The last reading of each backend; a restart forgets them. */
  private readonly readings = new Map<string, Reading>();

  constructor(private readonly backends: BackendLookup) {}

  /**
   * What is left, read again when the last reading is 5 minutes old. All who
   * look share one request. `again` doesn't wait for the 5 minutes. A slow
   * reading goes on by itself, and the last amount is given meanwhile.
   */
  async credit(
    id: string,
    { again = false }: { again?: boolean } = {}
  ): Promise<BackendCredit> {
    const config = this.backends.get(id);
    if (config === undefined) throw new NotFoundError('Backend', id);
    const url = nonEmpty(config.url) ?? DEFAULT_URLS[providerType(config)];
    if (config.type === 'fake' || isLocalServer({ type: config.type, url })) {
      return {
        state: 'not_told',
        why: 'It runs on your own computer or network, so it uses no credit.',
      };
    }
    const { hostname, origin } = new URL(url);
    const untold = WITH_OTHER_KEY[hostname];
    if (untold !== undefined) return { state: 'other_key', ...untold };
    const teller = TELLERS[hostname];
    if (teller === undefined) {
      return {
        state: 'not_told',
        why: "The office doesn't know a way to ask this provider. Look on its own site.",
      };
    }
    const key = nonEmpty(resolveApiKey(config));
    if (key === undefined) {
      return { state: 'unread', problem: 'The backend has no key.' };
    }

    const of = JSON.stringify([origin, key]);
    let reading = this.readings.get(id);
    if (reading?.of !== of) {
      reading = { of };
      this.readings.set(id, reading);
    }
    const age = performance.now() - (reading.triedAt ?? -Infinity);
    if (
      reading.running === undefined &&
      age >= (again ? AT_LEAST_MS : HOLDS_MS)
    ) {
      const current = reading;
      current.running = read(teller, origin, key, current).finally(() => {
        current.running = undefined;
        current.triedAt = performance.now();
      });
    }
    if (reading.running !== undefined) {
      await (reading.amounts === undefined
        ? reading.running
        : atMost(PATIENCE_MS, reading.running));
    }
    return describe(teller, reading);
  }
}

const providerType = ({ type }: BackendConfig) =>
  type === 'fake' ? 'ollama' : type;

/** Waits for something, but not longer than this. */
async function atMost(ms: number, work: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const enough = new Promise<void>(resolve => {
    timer = setTimeout(resolve, ms);
  });
  await Promise.race([work, enough]);
  clearTimeout(timer);
}

/** The text of an answer, if it comes in time and isn't huge. */
async function textOf(response: Response, ms: number): Promise<string> {
  const reader = response.body?.getReader();
  if (reader === undefined) return '';
  // Ends the reading below, with what came until then
  const timer = setTimeout(
    () => void reader.cancel().catch(() => undefined),
    Math.max(0, ms)
  );
  try {
    const parts: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(parts).toString('utf8');
      parts.push(value);
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new RangeError('too large');
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Asks the provider, and notes what came of it. Never fails. */
async function read(
  { name, path, read: amountsIn }: Teller,
  origin: string,
  key: string,
  reading: Reading
): Promise<void> {
  const failed = (problem: string) => void (reading.problem = problem);
  const started = performance.now();
  const left = () => TIMEOUT_MS - (performance.now() - started);
  let answer: unknown;
  try {
    const response = await fetch(`${origin}${path}`, {
      headers: { Authorization: `Bearer ${key}` },
      // The key goes to this address and no other
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    reading.forbidden = response.status === 403;
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return failed(
        response.status === 401 || response.status === 403
          ? `${name} refused the key for this.`
          : `${name} answered with error ${response.status}.`
      );
    }
    // Node can lose the signal once the headers are in, so the body has a
    // time limit of its own
    answer = JSON.parse(await textOf(response, left()));
  } catch (error) {
    const { name: kind } = error as Error;
    return failed(
      kind === 'TimeoutError' || left() <= 0
        ? `${name} didn't answer within ${TIMEOUT_MS / 1000} seconds.`
        : kind === 'SyntaxError' || kind === 'RangeError'
          ? `${name} gave an answer that the office can't read.`
          : `${name} can't be reached.`
    );
  }
  try {
    reading.amounts = amountsIn(answer);
    reading.readAt = new Date().toISOString();
    reading.problem = undefined;
  } catch {
    failed(`${name} gave an answer that the office can't read.`);
  }
}

function describe({ forbidden }: Teller, reading: Reading): BackendCredit {
  const { running, triedAt = 0, amounts, readAt, problem } = reading;
  const next_seconds =
    running !== undefined
      ? 2
      : Math.max(1, Math.ceil((triedAt + HOLDS_MS - performance.now()) / 1000));
  if (reading.forbidden === true && forbidden !== undefined) {
    return { state: 'other_key', ...forbidden, next_seconds };
  }
  return {
    state: amounts === undefined ? 'unread' : 'told',
    ...(amounts === undefined ? {} : { amounts, read_at: readAt }),
    ...(problem === undefined ? {} : { problem }),
    next_seconds,
  };
}
