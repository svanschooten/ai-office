/**
 * Zod schemas for AI.Office configuration files
 *
 * These schemas define the structure and validation rules for all YAML configurations.
 */

import {
  NOTIFICATION_CHOICES,
  NOTIFICATION_KIND_IDS,
  NOTIFICATION_KINDS,
  NOTIFICATION_WAYS,
  type NotificationKind,
} from '../notifications';
import { EDITOR_IDS } from '../desktop';
import { z } from 'zod';
import { PlaybookIdSchema } from './playbooks';
import { checkpointOf } from '../checkpoints';
import { NO_CHECKS } from '../checks';
import { TOOL_CATALOG, TOOL_IDS, type ToolMeta } from '../tool-catalog';
import { POSITION_ROLES } from '../roles';
import { TEXT_RULES } from '../text-rule';
import { SEARCH_SERVICE_IDS } from './web-search';
import {
  DEFAULT_SIGN_OFF,
  SIGN_OFF_VARIABLES,
  unknownVariables,
} from '../sign-off';

/** What a backend allows, enforced by the scheduler. A missing limit is no limit. */
const BackendLimitsSchema = z.object({
  /** Calls in flight at once. */
  max_concurrent: z.number().int().min(1).optional(),
  /** Requests per minute. */
  rpm: z.number().int().min(1).optional(),
  /** Tokens per minute. */
  tpm: z.number().int().min(1).optional(),
  /** The most tokens one call may use. */
  max_tokens_per_call: z.number().int().min(1).optional(),
});

/** Price of a model in US dollars per million tokens. */
const PriceSchema = z.object({
  input_per_mtok: z.number().min(0),
  output_per_mtok: z.number().min(0),
  /** Input read from the provider's prompt cache. Default: Anthropic's rate on `anthropic`, else the input price. */
  cache_read_per_mtok: z.number().min(0).optional(),
  /** Input written to the cache, where that is charged apart. Same default. */
  cache_write_per_mtok: z.number().min(0).optional(),
});

const ModelPricingSchema = PriceSchema.extend({
  /** What a request costs whose input, cached tokens included, is longer than `over_tokens`. Default: Anthropic's prices for Claude Haiku 5.5 on `anthropic`, else the same as any other. */
  long_prompt: PriceSchema.extend({
    over_tokens: z.number().int().min(1),
  }).optional(),
});

// Backend configuration schema
/** The backends that call a real provider. */
export const PROVIDER_BACKEND_TYPES = [
  'ollama',
  'openai',
  'anthropic',
  'openai-compatible',
] as const;

export const BackendSchema = z.object({
  /** `fake` answers from a script, for tests. */
  type: z.enum([...PROVIDER_BACKEND_TYPES, 'fake']),
  /** The script a `fake` backend answers from. */
  script: z.string().min(1).optional(),
  /** Where a `fake` backend writes each call it gets, as JSON lines. */
  record: z.string().min(1).optional(),
  url: z.string().url().optional(),
  api_key: z.string().optional(),
  /** Name of the environment variable holding the key (preferred over `api_key`). */
  api_key_env: z
    .string()
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
    .optional(),
  priority: z.number().int().min(1).optional(),
  timeout: z.number().int().optional().default(30000),
  limits: BackendLimitsSchema.optional(),
  /** Optional price per model id, for cost tracking. */
  pricing: z.record(z.string(), ModelPricingSchema).optional(),
  /** The models that can see images; `*` for all. Default: all on Anthropic's and OpenAI's own servers, else none. */
  vision_models: z.array(z.string().min(1)).optional(),
  /** The models whose provider says it keeps no text; `*` for all (ADR-036). */
  private_models: z.array(z.string().min(1)).optional(),
});

export const BackendsConfigSchema = z.object({
  backends: z.record(z.string(), BackendSchema),
});

// Code execution (see src/runtime/execution)
const ExecutionNetworkSchema = z.enum(['none', 'egress', 'own_network']).meta({
  'x-labels': {
    none: 'No network',
    egress: 'The internet only',
    own_network: 'The internet and your own network',
  },
});
const ExecutionLanguageSchema = z.enum(['javascript', 'python', 'bash']);

/** Not an option of the program it is handed to, such as `--privileged`. */
const ImageSchema = z
  .string()
  .regex(/^[A-Za-z0-9][\w.\-/:@]*$/, 'is not the name of a container image');

export const ExecutionConfigSchema = z.object({
  runner: z
    .enum(['auto', 'docker', 'podman', 'bwrap', 'disabled'])
    .optional()
    .default('auto')
    .describe(
      'What runs the code of workers: auto takes Docker, else Podman. disabled runs none.'
    ),
  network: ExecutionNetworkSchema.optional()
    .default('none')
    .describe(
      'egress lets that code reach the internet, but not your own network or this machine. own_network lets it reach those too, such as your router and other computers. A position can say otherwise.'
    ),
  quad9: z
    .boolean()
    .optional()
    .default(true)
    .describe(
      "Who looks up names for code that may reach the internet only. On: Quad9, a public service, which sees the names; names of devices in your house don't work. Off: the name server this computer uses itself, so your router or provider sees them, and that code can look up the names of devices in your house, but not reach them."
    ),
  image: ImageSchema.optional()
    .default('node:22-bookworm')
    .describe('The container image it runs in.'),
  browser_image: ImageSchema.optional()
    .default('mcr.microsoft.com/playwright:v1.66.1-noble')
    .describe(
      'What take_screenshot runs in: an image with Node.js and Chromium.'
    ),
  memory_mb: z.number().int().positive().optional().default(512),
  cpus: z.number().positive().optional().default(1),
  pids: z.number().int().positive().optional().default(256),
  max_output_bytes: z.number().int().positive().optional().default(1_000_000),
  env: z
    .record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.string())
    .optional()
    .default({})
    .describe(
      'Variables that code gets, as JSON. The values saved are shown as [hidden]; leave those as they are to keep them.'
    ),
});

// Web tools (see src/tools/web-guard.ts)
const WebConfigSchema = z.object({
  allow_private: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'Lets workers open pages on this machine and your local network.'
    ),
  denylist: z.array(z.string()).optional().default([]),
  allowlist: z.array(z.string()).optional().default([]),
  max_redirects: z.number().int().min(0).optional().default(5),
  max_bytes: z.number().int().positive().optional().default(5_000_000),
  timeout_ms: z.number().int().positive().optional().default(30_000),
  /** What `web_search` asks (see config/web-search.ts); off without a service. */
  search: z
    .object({
      service: z.enum(SEARCH_SERVICE_IDS).optional(),
      /** The variable the daemon reads the key from, instead of secrets.yaml. */
      api_key_env: z
        .string()
        .regex(/^[A-Za-z_][A-Za-z0-9_]*$/)
        .optional(),
    })
    .prefault({}),
});

// Worker turns (see src/runtime/turn-runner.ts)
const TurnsConfigSchema = z.object({
  /** How long a turn holds its messages before they go back to the queue. */
  lease_seconds: z.number().int().positive().optional().default(120),
  /** A message that failed this often is dead, with a notice in the inbox. */
  max_attempts: z.number().int().positive().optional().default(5),
  /** Most mail messages in one turn. */
  mail_batch: z.number().int().positive().optional().default(10),
  /** Rough token budget for the mail in one turn. */
  mail_tokens: z.number().int().positive().optional().default(4000),
  /** Priority points a waiting message gains per minute. */
  aging_per_minute: z.number().min(0).optional().default(1),
  /** First retry delay; doubles per attempt up to backoff_max_ms. */
  backoff_base_ms: z.number().int().positive().optional().default(5_000),
  backoff_max_ms: z.number().int().positive().optional().default(300_000),
  /** How long an asker waits for a reply before it is woken anyway. */
  reply_timeout_seconds: z.number().int().positive().optional().default(600),
  /** Most urgent messages put into a running turn. */
  max_urgent_per_turn: z.number().int().min(0).optional().default(3),
});

// Stopping the office (see src/agents/ceo/agent.ts)
const ShutdownConfigSchema = z.object({
  /** How long stopping waits for running turns to wind down. */
  timeout_seconds: z.number().min(0).optional().default(30),
});

// Projects in planning or execution where nothing moves (see src/runtime/stall-monitor.ts)
const StallConfigSchema = z.object({
  /** Minutes without progress before the manager is asked; 0 turns it off. */
  minutes: z.number().min(0).optional().default(30),
});

interface Switch {
  standard: boolean;
  description: string;
  example?: string;
}

/** A switch for each, on or off at first as `standard` says. */
const switches = <T extends string>(of: Record<T, Switch>) =>
  z.object(
    Object.fromEntries(
      Object.entries<Switch>(of).map(
        ([id, { standard, description, example }]) => [
          id,
          z
            .boolean()
            .optional()
            .default(standard)
            .meta({
              description,
              ...(example === undefined ? {} : { 'x-example': example }),
            }),
        ]
      )
    ) as Record<T, z.ZodDefault<z.ZodOptional<z.ZodBoolean>>>
  );

/** No default: one that isn't set follows `ways`, as before 0.9.0. */
const notificationKind = (id: NotificationKind) =>
  z
    .union([z.enum(NOTIFICATION_CHOICES), z.boolean()])
    .optional()
    .meta({
      description: NOTIFICATION_KINDS[id].description,
      'x-example': NOTIFICATION_KINDS[id].example,
    });

const NotificationKindsSchema = z.object(
  Object.fromEntries(
    NOTIFICATION_KIND_IDS.map(id => [id, notificationKind(id)])
  ) as Record<NotificationKind, ReturnType<typeof notificationKind>>
);

const NotificationsConfigSchema = z.object({
  kinds: NotificationKindsSchema.prefault({}).describe(
    'How you are told of each kind: all (a popup and a sound), popup, sound or none (still counted in the title)'
  ),
  ways: switches(NOTIFICATION_WAYS)
    .prefault({})
    .describe('From before 0.9.0, for a kind without a choice'),
});

const DesktopConfigSchema = z.object({
  editor: z
    .enum(EDITOR_IDS)
    .optional()
    .describe(
      "The editor that files are opened in, on the office's own computer. The first one found there when unset; `ai-office file editors` lists them."
    ),
});

/** Lets a form offer the backends that are set up. */
const picksBackend = (description: string) => ({
  description,
  'x-pick': 'backend',
});
/** Lets a form offer the models of the backend in the field `of` beside it. */
const picksModel = (of: string, description: string) => ({
  description,
  'x-pick': 'model',
  'x-backend': of,
});

const BenchmarksConfigSchema = z.object({
  shared: z
    .boolean()
    .optional()
    .default(true)
    .describe(
      'Show the benchmark results that others shared. The office fetches them from the website of AI.Office when someone opens the benchmarks, at most once a day, and sends nothing about you or your office.'
    ),
});

/** Refuses what no project could start with. */
function isCheckpointList(list: readonly string[]): boolean {
  try {
    const all = list.map(when => JSON.stringify(checkpointOf(when)));
    return new Set(all).size === all.length;
  } catch {
    return false;
  }
}

// Where you want to look before the work goes on (see checkpoints.ts)
const CheckpointsConfigSchema = z.object({
  /**
   * The most checkpoints a plan may propose, for you to keep or drop when you
   * approve it; 0 for none. A project can have its own number.
   */
  max_proposed: z.number().int().min(0).max(20).optional().default(2),
  /**
   * What each new project starts with: `design`, `milestones`, `result`,
   * `cost=5` (in dollars), or in your own words.
   */
  default: z
    .array(z.string().min(1).max(1000))
    .max(20)
    .refine(isCheckpointList, 'has one twice, or a cost without an amount')
    .optional()
    .default([]),
});

// What earlier reviews taught (see config/lessons.ts)
const LessonsConfigSchema = z.object({
  /**
   * Draft lessons from the reviews of a completed project, for you to
   * approve. A project can choose for itself.
   */
  enabled: z.boolean().optional().default(false),
  backend: z
    .string()
    .optional()
    .meta(picksBackend("What drafts them; the CEO's backend when unset.")),
  model: z
    .string()
    .optional()
    .meta(picksModel('backend', "The model on it; the CEO's when unset.")),
  /** Most lessons a position gets, the office's and a project's together. */
  max_per_position: z.number().int().min(1).max(50).optional().default(10),
});

// What the office remembers of the user (ADR-034). The facts are not here
const MemoryConfigSchema = z.object({
  /**
   * Draft facts to remember from what you type for a project, for you to
   * approve. No worker gets one before that.
   */
  propose: z.boolean().optional().default(false),
  backend: z
    .string()
    .optional()
    .meta(picksBackend("What drafts them; the CEO's backend when unset.")),
  model: z
    .string()
    .optional()
    .meta(picksModel('backend', "The model on it; the CEO's when unset.")),
});

// Where the text of projects may go (ADR-036)
export const PrivacyConfigSchema = z.object({
  text_rule: z
    .enum(TEXT_RULES)
    .optional()
    .default('anywhere')
    .describe(
      'Which models may get the text of a new project: any, those on your computer or network and those marked private, or local ones only. Each project can have its own.'
    ),
});

const keepCount = (count: number, period: string) =>
  z
    .number()
    .int()
    .min(0)
    .max(1000)
    .optional()
    .default(count)
    .describe(`For how many ${period} to keep one each, with custom`);

// Backups (ADR-037, see src/runtime/backup/ in the daemon)
export const BackupsConfigSchema = z.object({
  folder: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Where backups go: a folder that is there already, such as one on another disk or a cloud drive. Not in or around the office's own folder or a project's. Unset, no backups are made."
    ),
  keep: z
    .enum(['spread', 'last', 'custom'])
    .optional()
    .default('spread')
    .describe(
      'Which to keep. spread: one for each of the last 7 days and the last 12 months, and one for each year. last: the newest ones. custom: your own numbers of days, weeks, months and years.'
    ),
  last: z
    .number()
    .int()
    .min(1)
    .max(1000)
    .optional()
    .default(7)
    .describe('How many to keep, with last'),
  days: keepCount(7, 'days'),
  weeks: keepCount(0, 'weeks'),
  months: keepCount(12, 'months'),
  years: keepCount(10, 'years'),
});

// Commits in your own git (ADR-035, see src/runtime/own-git/)
export const GitConfigSchema = z.object({
  sign_off: z
    .boolean()
    .optional()
    .default(true)
    .describe('Say below the message of a commit how the office made it'),
  sign_off_template: z
    .string()
    .max(4000)
    .optional()
    .default(DEFAULT_SIGN_OFF)
    .refine(template => unknownVariables(template).length === 0, {
      error: issue =>
        `has no ${unknownVariables(String(issue.input)).join(', ')}; it can have ${Object.keys(SIGN_OFF_VARIABLES).join(', ')}`,
    })
    .meta({
      description: `The lines of it, with variables such as {{project.name}}. A line whose variables are all empty is left out. There are: ${Object.keys(SIGN_OFF_VARIABLES).join(', ')}.`,
      'x-multiline': true,
    }),
  signed_off_by: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'Add `Signed-off-by` in your name. In many projects that is a legal statement, by a person: that you may give this code away.'
    ),
});

// Which agent runs a turn next (see src/runtime/scheduler.ts)
const SchedulerConfigSchema = z.object({
  /** Most turns running at once, over all agents. */
  max_parallel_turns: z.number().int().positive().optional().default(8),
  /** Also of one turn, that runs several commands at once. */
  max_sandboxes: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Most sandboxes running at once on this PC, over all projects. Another command waits until one ends. As many as `max_parallel_turns` when unset.'
    ),
  min_free_memory_mb: z
    .number()
    .int()
    .min(0)
    .optional()
    .default(512)
    .describe(
      'Memory of this PC, in MB, that stays free: another sandbox waits as long as it could take more than that leaves (`execution.memory_mb`). One can always run. 0 turns it off.'
    ),
});

// Retrying model calls (see src/runtime/model-call.ts)
const ModelCallsConfigSchema = z.object({
  /** Retries of a call that failed transiently or was rate limited. */
  max_retries: z.number().int().min(0).optional().default(3),
  /** First retry delay; doubles per retry up to backoff_max_ms. */
  backoff_base_ms: z.number().int().positive().optional().default(1_000),
  backoff_max_ms: z.number().int().positive().optional().default(30_000),
  /**
   * How long one model call may take before it is given up and retried. A
   * small model on a CPU, or a long reasoning call, can take minutes.
   */
  timeout_seconds: z.number().positive().optional().default(600),
});

const LimitSchema = z.object({
  /** Input and output tokens. */
  tokens: z.number().int().positive().optional(),
  /** US dollars, estimated from the backends' `pricing`. */
  cost: z.number().positive().optional(),
});

// Spending limits (see src/runtime/budget-service.ts)
const BudgetsConfigSchema = z.object({
  /** For a project without a budget of its own. */
  project: LimitSchema.optional(),
  /** For a small job without a budget of its own. */
  job: LimitSchema.optional().default({ tokens: 500_000 }),
  /** For the whole office, per day (UTC). */
  daily: LimitSchema.optional(),
  /** The share of a budget at which the user is warned. */
  warn_at: z.number().gt(0).max(1).optional().default(0.8),
  turn: z
    .object({
      /** Most steps of a turn's agent loop. */
      max_steps: z.number().int().positive().optional(),
      /** A turn's agent loop stops once it used this many tokens; cached input counts for a tenth. */
      max_tokens: z.number().int().positive().optional().default(200_000),
    })
    .prefault({}),
});

// Prompt context (see src/runtime/conversation-context.ts)
const ContextConfigSchema = z.object({
  summary_backend: z
    .string()
    .optional()
    .meta(
      picksBackend(
        "Summarises old conversation; the CEO's when unset (the worker's own in an office from before 0.9.0). A small model is enough, and costs less."
      )
    ),
  summary_model: z
    .string()
    .optional()
    .meta(
      picksModel('summary_backend', "The model on it; the CEO's when unset.")
    ),
  /** A thread summary is cut to this length. */
  max_summary_chars: z.number().int().positive().optional().default(4000),
  /** A history entry is cut to this length in a prompt (the store keeps all). */
  max_entry_chars: z.number().int().positive().optional().default(8000),
});

// HTTP API server (see src/api/http-server.ts)
const TlsConfigSchema = z.union([
  z.literal('self-signed'),
  z.strictObject({ cert: z.string().min(1), key: z.string().min(1) }),
]);

export const ServerConfigSchema = z
  .object({
    host: z
      .string()
      .min(1)
      .optional()
      .default('127.0.0.1')
      .describe(
        'The address the office listens on. 127.0.0.1 is only this machine; `0.0.0.0` is every network it is on, and needs `tls` or `trusted_proxy`, and a token for each client.'
      ),
    port: z
      .number()
      .int()
      .min(1)
      .max(65535)
      .optional()
      .describe('5300 when unset. `AI_OFFICE_PORT` overrides it.'),
    tls: TlsConfigSchema.optional()
      .meta({
        'x-choices': {
          options: [
            { value: 'self-signed', label: 'A certificate the office makes' },
          ],
          own: 'My own certificate',
          fields: { cert: 'Certificate file', key: 'Key file' },
        },
      })
      .describe(
        "Encrypts connections. The one the office makes is for clients that pin it, such as the CLI and the web server; the paths of your own are on the daemon's machine."
      ),
    trusted_proxy: z
      .union([z.boolean(), z.string().min(1), z.array(z.string().min(1))])
      .optional()
      .meta({
        'x-choices': {
          options: [
            { value: true, label: 'One on this machine' },
            { value: false, label: 'Believe none' },
          ],
          own: 'These addresses',
        },
      })
      .describe(
        'A proxy that terminates TLS in front of the office, such as `10.0.0.2` or `10.0.0.0/24`. What it says about who is calling is believed. Unset, that is also believed of this machine, for a local web server, but it does not count as a proxy with TLS.'
      ),
    cors_origins: z
      .array(z.url())
      .optional()
      .default([])
      .describe(
        'Sites whose web pages may call the office, such as `https://app.example`. The web UI needs none.'
      ),
    rate_limit_per_minute: z
      .number()
      .int()
      .min(0)
      .optional()
      .default(600)
      .describe('Most requests per token per minute; 0 for no limit'),
    request_timeout_seconds: z
      .number()
      .int()
      .positive()
      .optional()
      .default(30)
      .describe('How long a client may take to send a request'),
    allowed_hosts: z
      .array(z.string())
      .optional()
      .default([])
      .describe(
        'Names the office and the web UI beside it are reached by, besides localhost and `host`, such as `office.example`'
      ),
    socket: z
      .union([z.boolean(), z.string().min(1)])
      .optional()
      .meta({
        'x-choices': {
          options: [
            { value: true, label: 'Yes' },
            { value: false, label: 'No' },
          ],
        },
      })
      .describe(
        "Also listen on a Unix socket that only your user can open, and that needs no token: `office.sock` in the office's folder. `config.yaml` can name another path."
      ),
  })
  .describe(
    'After the restart you have two minutes to keep new values. Otherwise the previous ones come back.'
  );

const PositionExecutionSchema = z
  .object({
    network: ExecutionNetworkSchema.optional().describe(
      'egress lets the code its workers run reach the internet, and so send project files there, but not your own network or this machine. own_network lets it reach your router, other computers and, with bwrap, services on this machine too, once you allowed that for the position. When unset, what config.yaml says: none, unless you set it.'
    ),
    image: ImageSchema.optional().describe(
      "The container image their code and commands run in; the office's when unset"
    ),
    browser_image: ImageSchema.optional().describe(
      "What take_screenshot runs in, an image with Node.js and Chromium; the office's when unset"
    ),
  })
  .optional();

// Checks on hand-in, of a project (`.ai-office/checks.yaml`) or a position
const CheckSchema = z.strictObject({
  id: z
    .string()
    .regex(/^[a-z][a-z0-9-]*$/)
    .max(40)
    .refine(id => id !== NO_CHECKS, `"${NO_CHECKS}" is not an id`),
  command: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .describe('Run with `sh -c` in the project folder, in the sandbox'),
  timeout_seconds: z
    .number()
    .int()
    .min(1)
    .max(900)
    .optional()
    .default(120)
    .describe('Stopped, and failed, after this long'),
  required: z
    .boolean()
    .optional()
    .default(true)
    .describe('Whether a task that fails it goes back to its owner'),
  image: ImageSchema.optional().describe(
    "Container image, instead of the position's or the office's"
  ),
});

const ChecksSchema = z
  .array(CheckSchema)
  .max(20)
  .refine(
    checks => new Set(checks.map(c => c.id)).size === checks.length,
    'Each check needs its own id'
  );

/** `<project>/.ai-office/checks.yaml`. */
export const ChecksFileSchema = z.strictObject({
  checks: ChecksSchema.nullish(),
});

// Position template schema. The web UI builds its form from it: what a field
// is for is its description, and `x-` keys say how to edit it.

/** Accepted, but nothing reads it: a form leaves it out. */
const NO_EFFECT = { 'x-hidden': true };

const PositionVariableSchema = z.object({
  name: z
    .string()
    .regex(/^[a-z][a-z0-9_]*$/)
    .describe('The prompt shows its value where it says {{name}}'),
  default: z.string().optional().describe('Its value'),
  description: z.string().optional(),
});

/** The tools a position can list, with what each does. */
const toolOptions = (TOOL_CATALOG as readonly ToolMeta[]).map(tool => ({
  value: tool.id,
  description: tool.description,
  group: tool.category,
  // These come without being listed
  ...(tool.alwaysGranted
    ? { granted: 'always' }
    : tool.role !== undefined
      ? { granted: tool.role }
      : tool.id === 'read_playbook'
        ? { granted: 'playbooks' }
        : {}),
}));

const PositionToolsSchema = z
  .object({
    allowed: z.array(z.enum(TOOL_IDS)).optional().meta({
      description: 'What its workers may use',
      'x-options': toolOptions,
    }),
    execute_code: z
      .object({
        languages: z.array(ExecutionLanguageSchema).min(1).optional(),
        timeout: z
          .number()
          .int()
          .optional()
          .default(60000)
          .describe('In milliseconds'),
      })
      .optional(),
    execute_command: z
      .object({
        allowed_commands: z
          .array(z.string())
          .optional()
          .describe(
            'The programs it may start. Policy, not protection: the sandbox is the boundary.'
          ),
        timeout: z
          .number()
          .int()
          .optional()
          .default(60000)
          .describe('In milliseconds'),
      })
      .optional(),
  })
  .optional();

const MessageTemplateSchema = z.object({
  /** Arguments the sender gives, besides those the message always takes. */
  fields: z.array(z.string()).optional(),
  /** Mustache markdown. */
  template: z.string().min(1),
});

const PositionWorkspaceSchema = z
  .object({
    sandbox_path: z.string().optional().default('./workspace').meta(NO_EFFECT),
    max_size_mb: z
      .number()
      .int()
      .optional()
      .default(100)
      .describe(
        'Maximum total workspace size, not counting .git, node_modules and .ai-office.'
      ),
    allowed_extensions: z
      .array(z.string())
      .optional()
      .describe(
        'File extensions the file tools may read and write. Use "" for files without an extension.'
      ),
    forbidden_paths: z
      .array(z.string())
      .optional()
      .describe(
        'Paths and patterns the file tools refuse, besides those they always do, e.g. `secrets/` or `*.pem`'
      ),
  })
  .optional();

/** Most model steps in a turn on a task, unless the position says. */
export const DEFAULT_TASK_STEPS = 20;
/** Most model steps in a turn that only answers messages. */
export const DEFAULT_MESSAGE_STEPS = 8;

const PositionLimitsSchema = z
  .object({
    max_concurrent_projects: z
      .number()
      .int()
      .max(1)
      .optional()
      .default(1)
      .meta(NO_EFFECT),
    max_context_messages: z
      .number()
      .int()
      .optional()
      .default(50)
      .describe('Messages kept in full before older ones are summarised'),
    max_task_steps: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(DEFAULT_TASK_STEPS)
      .describe(
        "Most model steps in a turn on a task; the office's `budgets.turn.max_steps` caps it"
      ),
    max_message_steps: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .default(DEFAULT_MESSAGE_STEPS)
      .describe(
        "Most model steps in a turn that only answers messages; the office's `budgets.turn.max_steps` caps it"
      ),
    token_budget_per_project: z
      .number()
      .int()
      .optional()
      .describe('Most tokens one of its workers may use on a project'),
  })
  .optional();

export const PositionSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  name: z.string().min(1).max(50),
  description: z
    .string()
    .max(200)
    .optional()
    .describe('What it does, for the CEO, who picks the team, and for you'),
  icon: z.string().optional().describe('An emoji'),
  role: z
    .enum(POSITION_ROLES)
    .optional()
    .describe(
      'Which kind of team slot the template fills (default `worker`). Only `project_manager` templates can manage a team.'
    ),
  default_backend: z
    .string()
    .optional()
    .meta(
      picksBackend(
        "What its workers run on; the CEO's when unset. A team proposal can change it."
      )
    ),
  default_model: z
    .string()
    .optional()
    .meta(
      picksModel('default_backend', "The model on it; the CEO's when unset")
    ),
  default_brave_mode: z.boolean().optional().default(false).meta(NO_EFFECT),
  system_prompt: z.string().min(50).meta({
    description:
      'Who its workers are and how they work, at least 50 characters. {{name}}, {{id}}, {{team}}, {{project}} and the variables below are filled in.',
    'x-multiline': true,
  }),
  variables: z
    .array(PositionVariableSchema)
    .optional()
    .describe('What the prompt can fill in'),
  tools: PositionToolsSchema,
  workspace: PositionWorkspaceSchema,
  limits: PositionLimitsSchema,
  execution: PositionExecutionSchema,
  checks: ChecksSchema.optional().describe(
    "Run when a worker of this position hands in a task, besides the project's own; the project's win where an id is the same"
  ),
  playbooks: z.array(PlaybookIdSchema).optional().meta({
    description:
      "Playbooks this position's workers may read with read_playbook; their prompt lists each one's `when` line",
    'x-pick': 'playbook',
  }),
  messages: z
    .record(z.string().regex(/^[a-z][a-z0-9_]*$/), MessageTemplateSchema)
    .optional()
    .describe(
      "The position's own message templates, e.g. `status_report`, over the office's"
    ),
});

// CEO position schema (special case)
export const CEOPositionSchema = z.object({
  id: z.literal('ceo'),
  name: z.string().min(1).max(50),
  description: z.string().max(200).optional(),
  icon: z.string().optional(),
  // Both empty until a model is connected
  backend: z.string().default(''),
  model: z.string().default(''),
  user_prompt_extension: z.string().max(2000).optional(),
  system_prompt: z.string().min(50),
  tools: z
    .object({
      allowed: z.array(z.string()).optional(),
      approval_required: z.array(z.string()).optional(),
    })
    .optional(),
});

// Worker instance schema
export const WorkerSchema = z.object({
  // `worker-<uuid>`; workers hired before ticket 023 have `worker-<name>-<ms>`
  id: z.string().regex(/^worker-[a-z0-9-]+$/),
  name: z.string(),
  position: z.string(),
  team: z.string().nullable().optional(),
  root_directory: z.string(),
  backend: z.string(),
  model: z.string(),
  brave_mode: z.boolean().optional().default(false),
  spawned_by: z.enum(['ceo', 'user']),
  spawned_at: z.string().datetime(),
  spawn_reason: z.string().max(500).optional(),
  /** Legacy and ignored: a worker's status lives only in the `workers` table. */
  status: z.string().optional(),
  current_project: z.string().optional(),
  variables: z.record(z.string(), z.string()).optional(),
  /** The slot of the team proposal it fills. */
  slot_id: z.string().optional(),
  /** The template version it works from. */
  template_version: z.string().optional(),
  /** The version of each playbook it reads, by id (ADR-023). */
  playbook_versions: z.record(z.string(), z.string()).optional(),
  /** The role of the slot the worker fills. */
  role: z.enum(POSITION_ROLES).optional(),
  /** The lead project manager: the CEO's one contact for the project. */
  lead: z.boolean().optional(),
  /** The workstream this worker manages or works in. */
  workstream: z.string().optional(),
});

const ModelRefSchema = z.strictObject({
  backend: z.string().min(1),
  model: z.string().min(1),
});

// Global configuration schema
export const GlobalConfigSchema = z.object({
  names_file: z
    .string()
    .optional()
    .default('~/.ai-office/config/names.txt')
    .meta({
      description: 'The file with the names of workers, one per line.',
      // The web UI edits the names themselves
      'x-hidden': true,
    }),
  name_collision_strategy: z
    .enum(['numerical_suffix', 'random_suffix'])
    .optional()
    .default('numerical_suffix'),
  log_directory: z
    .string()
    .min(1)
    .optional()
    .default('~/.ai-office/log')
    .describe(
      "Where the daemon writes its log. A client can name a new or empty folder, or one with only the office's logs, and not one in a project."
    ),
  default_backend: z
    .string()
    .optional()
    .meta({
      ...picksBackend('No longer used: what names no backend follows the CEO.'),
      ...NO_EFFECT,
    }),
  embedding_model: z
    .string()
    .optional()
    .default('Xenova/all-MiniLM-L6-v2')
    .meta({
      description:
        'Finds documents for wiki search. The daemon downloads the model from Hugging Face and loads it outside the sandbox, so only choose one you trust. hash needs no model and matches words only. To use one of your own, put its folder in `~/.ai-office/models/`. After the restart all documents are indexed again, and until then search finds less.',
      // Offered by the web UI, besides a name of your own
      examples: ['Xenova/all-MiniLM-L6-v2', 'hash'],
    }),
  default_position_variables: z
    .record(z.string(), z.record(z.string(), z.string()))
    .optional(),
  kept_models: z
    .strictObject({
      ceo: ModelRefSchema.optional().describe(
        'For a CEO whose own ceo.yaml names none'
      ),
      positions: ModelRefSchema.optional().describe(
        "For the positions that come with the office; without it they follow the CEO's model"
      ),
    })
    .optional()
    .describe(
      'Set by the upgrade to 0.9.0: what an office from before ran on, so that nothing moves by itself.'
    ),
  max_concurrent_teams: z.number().int().optional().default(3),
  max_workers_per_team: z.number().int().optional().default(5),
  max_total_workers: z.number().int().optional().default(15),
  execution: ExecutionConfigSchema.prefault({}),
  web: WebConfigSchema.prefault({}),
  server: ServerConfigSchema.prefault({}),
  turns: TurnsConfigSchema.prefault({}),
  scheduler: SchedulerConfigSchema.prefault({}),
  shutdown: ShutdownConfigSchema.prefault({}),
  stall: StallConfigSchema.prefault({}),
  checkpoints: CheckpointsConfigSchema.prefault({}),
  lessons: LessonsConfigSchema.prefault({}),
  memory: MemoryConfigSchema.prefault({}),
  privacy: PrivacyConfigSchema.prefault({}),
  backups: BackupsConfigSchema.prefault({}),
  git: GitConfigSchema.prefault({}),
  // The web UI chooses these with the bell, not in the settings form
  notifications: NotificationsConfigSchema.prefault({}).meta({
    'x-hidden': true,
  }),
  desktop: DesktopConfigSchema.prefault({}),
  benchmarks: BenchmarksConfigSchema.prefault({}),
  model_calls: ModelCallsConfigSchema.prefault({}),
  budgets: BudgetsConfigSchema.prefault({}),
  context: ContextConfigSchema.prefault({}),
  workspace_roots: z
    .array(z.string().min(1))
    .min(1)
    .optional()
    .describe(
      "Folders on the daemon's machine that a new project must be in; your home folder when unset. Projects you already have stay where they are."
    ),
  features: z
    .object({
      auto_terminate_idle_workers: z.boolean().optional().default(false),
      idle_timeout_minutes: z.number().int().optional().default(60),
      require_plan_approval: z.boolean().optional().default(true),
      require_team_approval: z.boolean().optional().default(true),
    })
    .optional(),
  logging: z
    .object({
      level: z
        .enum(['error', 'warn', 'info', 'debug'])
        .optional()
        .default('info'),
      format: z.enum(['json', 'text']).optional().default('json'),
      retention_days: z.number().int().optional().default(30),
    })
    .optional(),
});

/**
 * Format Zod validation errors into a human-readable string
 * @param error ZodError object
 * @returns Formatted error message
 */
export function formatZodErrors(error: z.ZodError): string {
  return error.issues
    .map(e => {
      const path = e.path.join('.');
      return `Field: ${path}\nExpected: ${e.message}`;
    })
    .join('\n\n');
}
