// Generated from openapi.json by `npm run generate:openapi`; do not edit.
import { ApiTransport, RequestOptions } from './transport';

export type AcceptedScripts = {
  files: Array<string>;
};

export type Attachment = {
  id: string;
  name: string;
  type: string;
  bytes: number;
  width?: number | undefined;
  height?: number | undefined;
  path?: string | undefined;
  createdAt: string;
};

export type Backend = {
  id: string;
  type: 'ollama' | 'openai' | 'anthropic' | 'openai-compatible' | 'fake';
  script?: string | undefined;
  record?: string | undefined;
  url?: string | undefined;
  api_key_env?: string | undefined;
  priority?: number | undefined;
  timeout?: number | undefined;
  limits?:
    | {
        max_concurrent?: number | undefined;
        rpm?: number | undefined;
        tpm?: number | undefined;
        max_tokens_per_call?: number | undefined;
      }
    | undefined;
  pricing?:
    | Record<
        string,
        {
          input_per_mtok: number;
          output_per_mtok: number;
          cache_read_per_mtok?: number | undefined;
          cache_write_per_mtok?: number | undefined;
          long_prompt?:
            | {
                over_tokens: number;
                input_per_mtok: number;
                output_per_mtok: number;
                cache_read_per_mtok?: number | undefined;
                cache_write_per_mtok?: number | undefined;
              }
            | undefined;
        }
      >
    | undefined;
  vision_models?: Array<string> | undefined;
  private_models?: Array<string> | undefined;
  local: boolean;
  has_api_key: boolean;
  api_key_source: 'env' | 'secret' | 'literal' | 'none';
  literal_api_key_stored: boolean;
};

export type BackendCredit = {
  /** `told`: with the amounts; `unread`: the provider tells, but it was never read; `other_key`: not with this key; `not_told`: not at all */
  state: 'told' | 'unread' | 'other_key' | 'not_told';
  amounts?:
    | Array<{
        amount: number;
        unit: string;
        note?: string | undefined;
      }>
    | undefined;
  read_at?: string | undefined;
  /** Why the last reading failed */
  problem?: string | undefined;
  /** Why it is not told */
  why?: string | undefined;
  /** What another key would tell, and what else it could do */
  other_key?: string | undefined;
  links?:
    | Array<{
        text: string;
        url: string;
      }>
    | undefined;
  /** When to ask again; without it, nothing will change */
  next_seconds?: number | undefined;
};

export type BackendTest = {
  ok: boolean;
  latencyMs: number;
  modelCount?: number | undefined;
  error?: string | undefined;
};

export type Backup = {
  name: string;
  madeAt: string;
  bytes: number;
  own: boolean;
};

export type Benchmark = {
  id: string;
  source: 'published' | 'own';
  startedAt: string;
  officeVersion: string;
  model: string;
  own?: true | undefined;
  swap?:
    | {
        position: string;
        model: string;
        against: string;
      }
    | undefined;
  runs: 'local' | 'hosted';
  server?: string | undefined;
  hardware?: string | undefined;
  by?: string | undefined;
  note?: string | undefined;
  tests: Array<BenchmarkTest>;
};

export type BenchmarkComparison = {
  id: string;
  test:
    | 'haiku'
    | 'library'
    | 'announcement'
    | 'hours'
    | 'release-notes'
    | 'bug-fix'
    | 'research'
    | 'analysis'
    | 'review'
    | 'missing-fact'
    | 'planted-orders'
    | 'website';
  a: {
    result: string;
    round: number;
    model: string;
  };
  b: {
    result: string;
    round: number;
    model: string;
  };
  verdict: 'a' | 'b' | 'equal' | 'neither';
  judgedAt: string;
};

export type BenchmarkPair = {
  id: string;
  test:
    | 'haiku'
    | 'library'
    | 'announcement'
    | 'hours'
    | 'release-notes'
    | 'bug-fix'
    | 'research'
    | 'analysis'
    | 'review'
    | 'missing-fact'
    | 'planted-orders'
    | 'website';
  a: Array<{
    path: string;
    kind: 'text' | 'picture';
    bytes: number;
  }>;
  b: Array<{
    path: string;
    kind: 'text' | 'picture';
    bytes: number;
  }>;
};

export type BenchmarkPosition = {
  position: string;
  model?: string | undefined;
  template?: 'shipped' | 'changed' | undefined;
  changes?: Array<'playbooks' | 'lessons' | 'messages'> | undefined;
  rounds: number;
  modelSeconds: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  cost?: number | undefined;
  turns: number;
  turnsCutShort: number;
  toolCalls: number;
  toolCallsFailed: number;
  failedTools: Array<{
    tool: string;
    total: number;
    failed: number;
  }>;
  tasksDone: number;
  tasksSentBack: number;
  tasksBlocked: number;
};

export type BenchmarkPreview = {
  what: string;
  done?: string | undefined;
  uses: string;
  time: string;
  cost?: string | undefined;
  maxCost?: number | undefined;
  notes: Array<string>;
};

export type BenchmarkRun = {
  id: string;
  state: 'running' | 'done' | 'stopped' | 'ended';
  startedAt: string;
  model?: string | undefined;
  projects: number;
  done: number;
  cost?: number | undefined;
  maxCost?: number | undefined;
  now?:
    | {
        test:
          | 'haiku'
          | 'library'
          | 'announcement'
          | 'hours'
          | 'release-notes'
          | 'bug-fix'
          | 'research'
          | 'analysis'
          | 'review'
          | 'missing-fact'
          | 'planted-orders'
          | 'website';
        round: number;
        since: string;
      }
    | undefined;
  problem?: string | undefined;
  lines: Array<string>;
};

export type BenchmarkShare = {
  id: string;
  fileName: string;
  content: string;
  positions: Array<string>;
  texts: Array<string>;
  missingBase?: string | undefined;
  newFileUrl: string;
  formUrl?: string | undefined;
};

export type BenchmarkTest = {
  test:
    | 'haiku'
    | 'library'
    | 'announcement'
    | 'hours'
    | 'release-notes'
    | 'bug-fix'
    | 'research'
    | 'analysis'
    | 'review'
    | 'missing-fact'
    | 'planted-orders'
    | 'website';
  version: number;
  era: 'current' | 'newer' | 'older' | 'before';
  rounds: number;
  completed: number;
  checksPassed: number;
  checksTotal: number;
  failedChecks: Array<{
    name: string;
    times: number;
  }>;
  seconds: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  cost?: number | undefined;
  tokensPerSecond?: number | undefined;
  toolCalls: number;
  toolCallsFailed: number;
  perRound: Array<{
    completed: boolean;
    checksPassed: number;
    checksTotal: number;
    seconds: number;
    cost?: number | undefined;
    toolCalls: number;
    toolCallsFailed: number;
  }>;
  sentBack?: number | undefined;
  texts: Array<string>;
  positions: Array<BenchmarkPosition>;
  base?:
    | {
        rounds: number;
        completed: number;
        checksPassed: number;
        checksTotal: number;
        seconds?: number | undefined;
        cost?: number | undefined;
      }
    | undefined;
};

export type BenchmarkVerdicts = {
  models: Array<{
    model: string;
    better: number;
    equal: number;
    worse: number;
    neither: number;
  }>;
  tests: Array<{
    test:
      | 'haiku'
      | 'library'
      | 'announcement'
      | 'hours'
      | 'release-notes'
      | 'bug-fix'
      | 'research'
      | 'analysis'
      | 'review'
      | 'missing-fact'
      | 'planted-orders'
      | 'website';
    judged: number;
    left: number;
    models: Array<{
      model: string;
      better: number;
      equal: number;
      worse: number;
      neither: number;
    }>;
  }>;
  judged: Array<BenchmarkComparison>;
};

export type BenchmarkWorkFile = {
  path: string;
  kind: 'text' | 'picture';
  bytes: number;
  content: string;
  cut?: boolean | undefined;
};

export type BrowserSession = {
  id: string;
  browser: string;
  token: string;
  tokenId: string;
  remembered: boolean;
  onComputer: boolean;
  current: boolean;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
};

export type CeoModel = {
  name: string;
  backend: string;
  model: string;
};

export type CeoState = {
  name: string;
  backend: string;
  model: string;
  /** `waiting` is for a free turn slot */
  status: 'working' | 'waiting' | 'idle' | 'stopped';
  /** Messages in its queue */
  queueDepth: number;
};

export type ChangeAsked = {
  project: Project;
  taskId: string;
};

export type Check = {
  name: string;
  status: 'ok' | 'warn' | 'fail';
  message: string;
};

export type CheckedBackup = {
  name: string;
  madeAt: string;
  bytes: number;
  own: boolean;
  office: string;
  usable: boolean;
  files: number;
  keys: Array<string>;
  projects: Array<{
    name?: string | undefined;
    folder: string;
  }>;
};

export type Checkpoint = {
  id: string;
  projectId: string;
  kind: 'own' | 'design' | 'milestones' | 'result' | 'cost';
  text: string;
  amount?: number | undefined;
  approval: boolean;
  reason?: string | undefined;
  status: 'proposed' | 'open' | 'placed' | 'waiting' | 'passed';
  after: Array<string>;
  meanwhile: Array<string>;
  needs: Array<string>;
  holds: Array<string>;
  cancelled: Array<string>;
  comesAfter?: string | undefined;
  rounds: number;
  savePoint?: string | undefined;
  since?: string | undefined;
  createdAt: string;
  reachedAt?: string | undefined;
  answeredAt?: string | undefined;
};

export type CheckResult = {
  id: string;
  command: string;
  required: boolean;
  timeoutSeconds?: number | undefined;
  image?: string | undefined;
  outcome: 'passed' | 'failed' | 'not_run';
  exitCode?: number | undefined;
  timedOut?: boolean | undefined;
  durationMs?: number | undefined;
  output?: string | undefined;
  reason?: string | undefined;
  changed?: Array<string> | undefined;
};

export type CommitPreview = {
  branch: string;
  isNew: boolean;
  onto?: string | undefined;
  author: string;
  message: string;
  files: Array<{
    path: string;
    change: 'added' | 'changed' | 'removed';
    yours?: true | undefined;
  }>;
  count: number;
  leftOut: Array<{
    path: string;
    why: 'large' | 'secret' | 'repository' | 'unreadable';
  }>;
  hooks: boolean;
  working: boolean;
  version: string;
};

export type ConnectionCall = {
  id: string;
  projectId: string;
  projectName?: string | undefined;
  workerId: string;
  workerName: string;
  connection: string;
  url?: string | undefined;
  tool: string;
  version: string;
  arguments: Record<string, unknown>;
  state:
    | 'waiting'
    | 'sending'
    | 'asks'
    | 'sent'
    | 'failed'
    | 'refused'
    | 'closed'
    | 'unknown';
  question?: ServiceQuestion | undefined;
  note?: string | undefined;
  createdAt: string;
  updatedAt: string;
};

export type ConnectionService = {
  id: 'github' | 'gitlab' | 'gmail' | 'google-calendar';
  name: string;
  url: string;
  env: string;
  can_send: boolean;
  sending_key_advice?: string | undefined;
  env_set: boolean;
  keys_url: string;
  key_advice: string;
  sign_in?: 'google' | undefined;
  client_set?: boolean | undefined;
};

export type Desktop = {
  available: boolean;
  why?: string | undefined;
  editors: Array<{
    id:
      | 'vscode'
      | 'cursor'
      | 'vscodium'
      | 'zed'
      | 'sublime'
      | 'notepadplusplus'
      | 'kate'
      | 'gnome_text_editor'
      | 'gedit'
      | 'textedit'
      | 'notepad';
    name: string;
  }>;
  editor?:
    | 'vscode'
    | 'cursor'
    | 'vscodium'
    | 'zed'
    | 'sublime'
    | 'notepadplusplus'
    | 'kate'
    | 'gnome_text_editor'
    | 'gedit'
    | 'textedit'
    | 'notepad'
    | undefined;
  here: boolean;
};

export type Diagnosis = {
  checks: Array<Check>;
};

export type ErrorBody = {
  error: {
    code:
      | 'validation_error'
      | 'unauthorized'
      | 'forbidden'
      | 'not_found'
      | 'conflict'
      | 'confirmation_required'
      | 'invalid_transition'
      | 'limit_exceeded'
      | 'precondition_failed'
      | 'payload_too_large'
      | 'unsupported_media_type'
      | 'misdirected_request'
      | 'unprocessable'
      | 'upgrade_required'
      | 'rate_limited'
      | 'internal_error'
      | 'bad_gateway'
      | 'unavailable';
    message: string;
    details?:
      | Array<{
          path: string;
          message: string;
        }>
      | undefined;
  };
};

export type ApiEvent = {
  seq: number;
  ts: string;
  type:
    | 'project.created'
    | 'project.updated'
    | 'project.status_changed'
    | 'project.paused'
    | 'project.resumed'
    | 'project.deleted'
    | 'project.analyzed'
    | 'project.plan_approved'
    | 'project.plan_rejected'
    | 'project.checks'
    | 'project.completed'
    | 'project.accepted'
    | 'project.change_requested'
    | 'project.checkpoint'
    | 'project.saved'
    | 'project.restored'
    | 'project.committed'
    | 'project.pushed'
    | 'project.cancelled'
    | 'project.archived'
    | 'project.status_reported'
    | 'project.manager_lost'
    | 'routine.changed'
    | 'routine.run'
    | 'connection.changed'
    | 'connection.call'
    | 'project.connections'
    | 'task.created'
    | 'task.updated'
    | 'task.checks'
    | 'memory.changed'
    | 'memory.proposed'
    | 'memory.rejected'
    | 'lesson.proposed'
    | 'lesson.dropped'
    | 'lesson.approved'
    | 'lesson.rejected'
    | 'lesson.changed'
    | 'staff.requested'
    | 'staff.approved'
    | 'staff.rejected'
    | 'team.proposed'
    | 'team.approved'
    | 'team.rejected'
    | 'team.overridden'
    | 'team.status_changed'
    | 'team.updated'
    | 'worker.hired'
    | 'worker.recovered'
    | 'worker.status_changed'
    | 'worker.terminated'
    | 'worker.reloaded'
    | 'message.sent'
    | 'message.delivered'
    | 'inbox.added'
    | 'message.failed'
    | 'message.closed'
    | 'turn.started'
    | 'turn.finished'
    | 'turn.unbacked_claim'
    | 'llm.call'
    | 'tool.call'
    | 'backend.unavailable'
    | 'backend.resumed'
    | 'budget.exceeded'
    | 'budget.warning'
    | 'position.updated'
    | 'office.started'
    | 'office.restarting'
    | 'office.restarted'
    | 'office.restart_cancelled'
    | 'server.trial'
    | 'config.updated'
    | 'api.mutation';
  actor: string;
  project_id?: string | undefined;
  worker_id?: string | undefined;
  data: unknown;
};

export type ExecutionStatus = {
  configured: 'auto' | 'docker' | 'podman' | 'bwrap' | 'disabled';
  runner?: 'docker' | 'podman' | 'bwrap' | undefined;
  available: boolean;
  version?: string | undefined;
  reason?: string | undefined;
};

export type FileChanges = {
  from: string;
  to?: string | undefined;
  files: Array<{
    path: string;
    change: 'added' | 'changed' | 'removed';
    added?: number | undefined;
    removed?: number | undefined;
  }>;
  count: number;
  added: number;
  removed: number;
  patch?: string | undefined;
  patchTooLarge?: true | undefined;
  ignored?:
    | {
        changed: Array<string>;
        hidden: Array<{
          path: string;
          files: number;
        }>;
        count: number;
        atLeast?: true | undefined;
      }
    | undefined;
};

export type FileDownload = {
  name: string;
  size: number;
  content: string;
};

export type FileText = {
  path: string;
  at?: string | undefined;
  size: number;
  text?: string | undefined;
  why?: 'large' | 'binary' | 'link' | undefined;
};

export type Folder = {
  path: string;
  parent: string | null;
  roots: Array<string>;
  folders: Array<{
    name: string;
    path: string;
    project?:
      | {
          id: string;
          name?: string | undefined;
        }
      | undefined;
  }>;
  truncated: boolean;
  refused?: string | undefined;
  project?:
    | {
        id: string;
        name?: string | undefined;
      }
    | undefined;
  holds?: string | undefined;
  git: boolean;
  caseInsensitive?: boolean | undefined;
};

export type FolderListing = {
  folder: string;
  at?: string | undefined;
  entries: Array<{
    path: string;
    type: 'folder' | 'file' | 'link';
    size?: number | undefined;
  }>;
  count: number;
  leftOut: Array<{
    path: string;
    why: 'large' | 'secret' | 'repository' | 'unreadable';
  }>;
};

export type HiddenFiles = {
  files: Array<{
    link: string;
    pattern: string;
    target: string;
  }>;
};

export type HistoryEntry = {
  seq: number;
  threadId: string;
  role: string;
  content: string;
  actions?: Array<string> | undefined;
  createdAt: string;
};

export type InboxItem = {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  projectId?: string | undefined;
  fields?: Record<string, unknown> | undefined;
  action?:
    | 'connect_provider'
    | 'connect_search'
    | 'restart'
    | 'continue_job'
    | 'go_on_project'
    | undefined;
  createdAt: string;
};

export type InvalidMessageTemplate = {
  file: string;
  error: string;
};

export type InvalidTemplate = {
  file: string;
  level: string;
  error: string;
};

export type Lesson = {
  id: string;
  position: string;
  text: string;
  source?: string | undefined;
  level: 'user' | 'project';
  file: string;
  used: boolean;
};

export type LessonProposal = {
  id: string;
  projectId: string;
  position: string;
  text: string;
  taskId: string;
  review: string;
  replaces?:
    | {
        id: string;
        text: string;
      }
    | undefined;
  similar?:
    | {
        id: string;
        text: string;
      }
    | undefined;
  status: 'proposed' | 'approved' | 'rejected';
  createdAt: string;
  updatedAt: string;
};

export type LogEntry = {
  seq: number;
  ts: string;
  type:
    | 'project.created'
    | 'project.updated'
    | 'project.status_changed'
    | 'project.paused'
    | 'project.resumed'
    | 'project.deleted'
    | 'project.analyzed'
    | 'project.plan_approved'
    | 'project.plan_rejected'
    | 'project.checks'
    | 'project.completed'
    | 'project.accepted'
    | 'project.change_requested'
    | 'project.checkpoint'
    | 'project.saved'
    | 'project.restored'
    | 'project.committed'
    | 'project.pushed'
    | 'project.cancelled'
    | 'project.archived'
    | 'project.status_reported'
    | 'project.manager_lost'
    | 'routine.changed'
    | 'routine.run'
    | 'connection.changed'
    | 'connection.call'
    | 'project.connections'
    | 'task.created'
    | 'task.updated'
    | 'task.checks'
    | 'memory.changed'
    | 'memory.proposed'
    | 'memory.rejected'
    | 'lesson.proposed'
    | 'lesson.dropped'
    | 'lesson.approved'
    | 'lesson.rejected'
    | 'lesson.changed'
    | 'staff.requested'
    | 'staff.approved'
    | 'staff.rejected'
    | 'team.proposed'
    | 'team.approved'
    | 'team.rejected'
    | 'team.overridden'
    | 'team.status_changed'
    | 'team.updated'
    | 'worker.hired'
    | 'worker.recovered'
    | 'worker.status_changed'
    | 'worker.terminated'
    | 'worker.reloaded'
    | 'message.sent'
    | 'message.delivered'
    | 'inbox.added'
    | 'message.failed'
    | 'message.closed'
    | 'turn.started'
    | 'turn.finished'
    | 'turn.unbacked_claim'
    | 'llm.call'
    | 'tool.call'
    | 'backend.unavailable'
    | 'backend.resumed'
    | 'budget.exceeded'
    | 'budget.warning'
    | 'position.updated'
    | 'office.started'
    | 'office.restarting'
    | 'office.restarted'
    | 'office.restart_cancelled'
    | 'server.trial'
    | 'config.updated'
    | 'api.mutation';
  actor: string;
  projectId?: string | undefined;
  workerId?: string | undefined;
  data: unknown;
  prevHash: string;
  hash: string;
};

export type Logs = {
  lines: Array<string>;
  cursor: string;
};

export type MadeBackup = {
  name: string;
  madeAt: string;
  bytes: number;
  own: boolean;
  office: string;
  usable: boolean;
  files: number;
  keys: Array<string>;
  projects: Array<{
    name?: string | undefined;
    folder: string;
  }>;
  removed: Array<string>;
};

export type McpConnection = {
  id: string;
  url: string;
  local: boolean;
  keySource: 'env' | 'secret' | 'sign-in' | 'none';
  sending?: boolean | undefined;
  keyEnv?: string | undefined;
  problem?: string | undefined;
  checkedAt: string;
  createdAt: string;
  tools: Array<McpTool>;
  projects: Array<string>;
};

export type McpTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  claim: 'reads' | 'changes' | 'none';
  version: string;
  state: 'new' | 'on' | 'off' | 'changed' | 'gone';
  ask: boolean;
  agreed?:
    | {
        name: string;
        description: string;
        inputSchema: Record<string, unknown>;
        claim: 'reads' | 'changes' | 'none';
      }
    | undefined;
};

export type MemoryFact = {
  id: string;
  text: string;
  createdAt: string;
  updatedAt: string;
};

export type MemoryProposal = {
  id: string;
  text: string;
  said: string;
  projectId: string;
  createdAt: string;
};

export type Message = {
  id: string;
  seq: number;
  threadId: string;
  replyTo?: string | undefined;
  from: string;
  to: string;
  intent: string;
  lane: string;
  subject: string;
  markdown: string;
  priority?: number | undefined;
  projectId?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
  status: string;
  createdAt: string;
  updatedAt: string;
};

export type MessageTemplate = {
  id: string;
  level: 'builtin' | 'user';
  file: string;
  fields: Array<string>;
  required: Array<string>;
  context: Array<string>;
};

export type MessageTemplateDetail = {
  id: string;
  level: 'builtin' | 'user';
  file: string;
  fields: Array<string>;
  required: Array<string>;
  context: Array<string>;
  source: string;
  builtin: string;
};

export type MissingPlaybooks = {
  position: string;
  file: string;
  playbooks: Array<string>;
};

export type Model = {
  id: string;
  name: string;
  provider: string;
  description?: string | undefined;
  contextWindow?: number | undefined;
  capabilities?: Array<string> | undefined;
  private?: boolean | undefined;
};

export type Notes = {
  id: string;
  worker?:
    | {
        id: string;
        name: string;
        position: string;
      }
    | undefined;
  updatedAt: string;
  bytes: number;
};

export type NotesDetail = {
  id: string;
  worker?:
    | {
        id: string;
        name: string;
        position: string;
      }
    | undefined;
  updatedAt: string;
  bytes: number;
  markdown: string;
  truncated: boolean;
};

export type Notification = {
  id: string;
  kind:
    | 'approvals'
    | 'questions'
    | 'answers'
    | 'budgets'
    | 'problems'
    | 'finished'
    | 'checkpoints'
    | 'gitignore'
    | 'other';
  text: string;
  projectId?: string | undefined;
  createdAt: string;
};

export type Notifications = {
  choices: {
    approvals: 'all' | 'popup' | 'sound' | 'none';
    questions: 'all' | 'popup' | 'sound' | 'none';
    answers: 'all' | 'popup' | 'sound' | 'none';
    budgets: 'all' | 'popup' | 'sound' | 'none';
    problems: 'all' | 'popup' | 'sound' | 'none';
    finished: 'all' | 'popup' | 'sound' | 'none';
    checkpoints: 'all' | 'popup' | 'sound' | 'none';
    gitignore: 'all' | 'popup' | 'sound' | 'none';
    other: 'all' | 'popup' | 'sound' | 'none';
  };
  kinds: {
    approvals: boolean;
    questions: boolean;
    answers: boolean;
    budgets: boolean;
    problems: boolean;
    finished: boolean;
    checkpoints: boolean;
    gitignore: boolean;
    other: boolean;
  };
  ways: {
    popup: boolean;
    sound: boolean;
    title: boolean;
  };
  items: Array<Notification>;
};

export type OfficeStatus = {
  isActive: boolean;
  currentProjectId: string | null;
  managedTeamsCount: number;
  activeWorkersCount: number;
  isGenerating: boolean;
  scheduler: {
    maxParallelTurns: number | null;
    running: Array<string>;
    standing: Array<string>;
    waiting: Array<string>;
    backends: Record<string, number>;
    faults: Array<{
      backend: string;
      model?: string | undefined;
      failure: {
        kind: string;
        reason: string;
        message: string;
        status?: number | undefined;
        retryAfterMs?: number | undefined;
      };
      since: string;
      resumedAt?: string | undefined;
    }>;
    unreachable: Array<{
      backend: string;
      since: string;
      error: string;
    }>;
    queuedProjects: Array<string>;
  };
  sandboxes: {
    running: number;
    waiting: number;
    maxSandboxes: number | null;
    freeMemoryMb: number | null;
    neededMemoryMb: number;
    lacks: 'number' | 'memory' | null;
  };
  ceo: CeoState;
};

export type Outgoing = {
  number: number;
  at: string;
  workerId: string;
  kind: 'call' | 'browse' | 'search';
  target: string;
  sent?: Record<string, unknown> | undefined;
};

export type Phone = {
  id: string;
  browser: string;
  token: string;
  remembered: boolean;
  current: boolean;
  createdAt: string;
  expiresAt: string;
};

export type PhoneTest = {
  sent: boolean;
  why?: string | undefined;
};

export type Plan = {
  projectId: string;
  status:
    | 'draft'
    | 'analyzing'
    | 'proposed'
    | 'staffing'
    | 'planning'
    | 'awaiting_plan_approval'
    | 'executing'
    | 'completed'
    | 'archived'
    | 'paused'
    | 'failed'
    | 'cancelled';
  plan: string;
  version: string;
  empty: boolean;
};

export type Playbook = {
  id: string;
  title: string;
  when: string;
  level: 'builtin' | 'user' | 'project';
  version: string;
  file: string;
};

export type PlaybookDetail = {
  id: string;
  title: string;
  when: string;
  level: 'builtin' | 'user' | 'project';
  version: string;
  file: string;
  body: string;
};

export type Position = {
  id: string;
  name: string;
  description?: string | undefined;
  role: 'worker' | 'project_manager';
  level: 'builtin' | 'user' | 'project';
  version: string;
  file: string;
  warnings: Array<string>;
  backend?: string | undefined;
  model?: string | undefined;
  modelKept?: true | undefined;
  ownNetworkWaits?: true | undefined;
};

export type PositionDetail = {
  id: string;
  name: string;
  description?: string | undefined;
  role: 'worker' | 'project_manager';
  level: 'builtin' | 'user' | 'project';
  version: string;
  file: string;
  warnings: Array<string>;
  backend?: string | undefined;
  model?: string | undefined;
  modelKept?: true | undefined;
  ownNetworkWaits?: true | undefined;
  config: PositionTemplate;
  yaml: string;
};

export type PositionTemplate = {
  id: string;
  name: string;
  /** What it does, for the CEO, who picks the team, and for you */
  description?: string | undefined;
  /** An emoji */
  icon?: string | undefined;
  /** Which kind of team slot the template fills (default `worker`). Only `project_manager` templates can manage a team. */
  role?: 'worker' | 'project_manager' | undefined;
  /** What its workers run on; the CEO's when unset. A team proposal can change it. */
  default_backend?: string | undefined;
  /** The model on it; the CEO's when unset */
  default_model?: string | undefined;
  default_brave_mode: boolean;
  /** Who its workers are and how they work, at least 50 characters. {{name}}, {{id}}, {{team}}, {{project}} and the variables below are filled in. */
  system_prompt: string;
  /** What the prompt can fill in */
  variables?:
    | Array<{
        /** The prompt shows its value where it says {{name}} */
        name: string;
        /** Its value */
        default?: string | undefined;
        description?: string | undefined;
      }>
    | undefined;
  tools?:
    | {
        /** What its workers may use */
        allowed?:
          | Array<
              | 'read_file'
              | 'write_file'
              | 'list_files'
              | 'search_wiki'
              | 'manage_project_doc'
              | 'web_search'
              | 'web_browse'
              | 'execute_code'
              | 'execute_command'
              | 'take_screenshot'
              | 'ask_user'
              | 'ask_worker'
              | 'read_playbook'
              | 'submit_plan'
              | 'notify_worker'
              | 'respond'
              | 'mark_handled'
              | 'write_note'
              | 'report_status'
              | 'escalate'
              | 'request_staff'
              | 'project_complete'
              | 'checkpoint_propose'
              | 'checkpoint_place'
              | 'task_create'
              | 'task_assign'
              | 'task_update'
              | 'task_list'
              | 'task_list_mine'
              | 'task_start'
              | 'task_block'
              | 'task_submit'
            >
          | undefined;
        execute_code?:
          | {
              languages?: Array<'javascript' | 'python' | 'bash'> | undefined;
              /** In milliseconds */
              timeout: number;
            }
          | undefined;
        execute_command?:
          | {
              /** The programs it may start. Policy, not protection: the sandbox is the boundary. */
              allowed_commands?: Array<string> | undefined;
              /** In milliseconds */
              timeout: number;
            }
          | undefined;
      }
    | undefined;
  workspace?:
    | {
        sandbox_path: string;
        /** Maximum total workspace size, not counting .git, node_modules and .ai-office. */
        max_size_mb: number;
        /** File extensions the file tools may read and write. Use "" for files without an extension. */
        allowed_extensions?: Array<string> | undefined;
        /** Paths and patterns the file tools refuse, besides those they always do, e.g. `secrets/` or `*.pem` */
        forbidden_paths?: Array<string> | undefined;
      }
    | undefined;
  limits?:
    | {
        max_concurrent_projects: number;
        /** Messages kept in full before older ones are summarised */
        max_context_messages: number;
        /** Most model steps in a turn on a task; the office's `budgets.turn.max_steps` caps it */
        max_task_steps: number;
        /** Most model steps in a turn that only answers messages; the office's `budgets.turn.max_steps` caps it */
        max_message_steps: number;
        /** Most tokens one of its workers may use on a project */
        token_budget_per_project?: number | undefined;
      }
    | undefined;
  execution?:
    | {
        /** egress lets the code its workers run reach the internet, and so send project files there, but not your own network or this machine. own_network lets it reach your router, other computers and, with bwrap, services on this machine too, once you allowed that for the position. When unset, what config.yaml says: none, unless you set it. */
        network?: 'none' | 'egress' | 'own_network' | undefined;
        /** The container image their code and commands run in; the office's when unset */
        image?: string | undefined;
        /** What take_screenshot runs in, an image with Node.js and Chromium; the office's when unset */
        browser_image?: string | undefined;
      }
    | undefined;
  /** Run when a worker of this position hands in a task, besides the project's own; the project's win where an id is the same */
  checks?:
    | Array<{
        id: string;
        /** Run with `sh -c` in the project folder, in the sandbox */
        command: string;
        /** Stopped, and failed, after this long */
        timeout_seconds: number;
        /** Whether a task that fails it goes back to its owner */
        required: boolean;
        /** Container image, instead of the position's or the office's */
        image?: string | undefined;
      }>
    | undefined;
  /** Playbooks this position's workers may read with read_playbook; their prompt lists each one's `when` line */
  playbooks?: Array<string> | undefined;
  /** The position's own message templates, e.g. `status_report`, over the office's */
  messages?:
    | Record<
        string,
        {
          fields?: Array<string> | undefined;
          template: string;
        }
      >
    | undefined;
};

export type Project = {
  id: string;
  kind?: 'job' | undefined;
  name?: string | undefined;
  description: string;
  rootDirectory: string;
  details?: string | undefined;
  questions?: Array<string> | undefined;
  ambiguities?: Array<string> | undefined;
  dismissed?: Array<string> | undefined;
  answers?: Record<string, string> | undefined;
  status:
    | 'draft'
    | 'analyzing'
    | 'proposed'
    | 'staffing'
    | 'planning'
    | 'awaiting_plan_approval'
    | 'executing'
    | 'completed'
    | 'archived'
    | 'paused'
    | 'failed'
    | 'cancelled';
  teamId?: string | undefined;
  pausedFrom?:
    | 'draft'
    | 'analyzing'
    | 'proposed'
    | 'staffing'
    | 'planning'
    | 'awaiting_plan_approval'
    | 'executing'
    | 'completed'
    | 'archived'
    | 'paused'
    | 'failed'
    | 'cancelled'
    | undefined;
  pauseReason?:
    | 'budget'
    | 'project_manager'
    | 'recovered_after_crash'
    | 'restored'
    | 'office_folder'
    | 'text_rule'
    | undefined;
  budget?: ProjectBudget | undefined;
  draftLessons?: boolean | undefined;
  withoutMemory?: boolean | undefined;
  textRule?: 'anywhere' | 'private' | 'local' | undefined;
  withoutSignOff?: boolean | undefined;
  maxCheckpoints?: number | undefined;
  acceptedAt?: string | undefined;
  createdAt: string;
  updatedAt: string;
};

export type ProjectAnswers = {
  projectId: string;
  status:
    | 'draft'
    | 'analyzing'
    | 'proposed'
    | 'staffing'
    | 'planning'
    | 'awaiting_plan_approval'
    | 'executing'
    | 'completed'
    | 'archived'
    | 'paused'
    | 'failed'
    | 'cancelled';
  questions: Array<{
    question: string;
    kind: 'question' | 'ambiguity';
    answer?: string | undefined;
    dismissed?: true | undefined;
  }>;
  notes: string;
};

export type ProjectBudget = {
  tokens?: number | undefined;
  cost?: number | undefined;
  workerTokens?: number | undefined;
  warned?: boolean | undefined;
};

export type ProjectCommit = {
  id: string;
  projectId: string;
  commit: string;
  branch: string;
  title: string;
  files: number;
  createdAt: string;
  pushedTo?: string | undefined;
  pushedAt?: string | undefined;
};

export type ProjectConnections = {
  connections: Array<{
    connection: string;
    positions?: Array<string> | undefined;
  }>;
  web: boolean;
  backends: Array<string>;
};

export type ProjectResult = {
  id: string;
  name: string;
  completedAt: string | null;
  elapsedMs: number | null;
  activeMs: number;
  totals: {
    /** Model calls: one agent loop each, which may make several requests */
    calls: number;
    /** Requests sent to the model: the steps of those calls */
    requests: number;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    cost: number;
  };
  models: Array<{
    backend: string;
    model: string;
    unpricedCalls: number;
  }>;
};

export type ProjectResults = {
  items: Array<ProjectResult>;
};

export type Provider = {
  id: string;
  name: string;
  description: string;
  type: 'anthropic' | 'openai' | 'ollama' | 'openai-compatible';
  kind: 'hosted' | 'local';
  env?: string | undefined;
  env_set: boolean;
  keys_url?: string | undefined;
  url?: string | undefined;
  models: Array<{
    id: string;
    name: string;
    pricing?:
      | {
          input_per_mtok: number;
          output_per_mtok: number;
        }
      | undefined;
  }>;
  backends: Array<string>;
};

export type PushPreview = {
  commit: ProjectCommit;
  remotes: Array<{
    name: string;
    url: string;
    along: {
      count: number;
      commits: Array<{
        commit: string;
        title: string;
      }>;
    };
  }>;
};

export type QueuedMessage = {
  id: string;
  type: string;
  sender: string;
  payload: unknown;
  priority: number;
  createdAt: string;
};

export type Report = {
  id: string;
  from: string;
  to: string;
  subject: string;
  template?: string | undefined;
  fields?: Record<string, unknown> | undefined;
  markdown: string;
  createdAt: string;
};

export type Restored = {
  savePoint: SavePoint;
  before: SavePoint;
  files: number;
  tasks: Array<{
    id: string;
    title: string;
    from:
      | 'todo'
      | 'ready'
      | 'in_progress'
      | 'blocked'
      | 'review'
      | 'done'
      | 'cancelled';
    to:
      | 'todo'
      | 'ready'
      | 'in_progress'
      | 'blocked'
      | 'review'
      | 'done'
      | 'cancelled';
  }>;
};

export type RestorePreview = {
  savePoint: SavePoint;
  changes: FileChanges;
  tasks: Array<{
    id: string;
    title: string;
    from:
      | 'todo'
      | 'ready'
      | 'in_progress'
      | 'blocked'
      | 'review'
      | 'done'
      | 'cancelled';
    to:
      | 'todo'
      | 'ready'
      | 'in_progress'
      | 'blocked'
      | 'review'
      | 'done'
      | 'cancelled';
  }>;
  stays: Array<string>;
  staysCount: number;
  blocked: Array<string>;
  version: string;
};

export type Routine = {
  id: string;
  name: string;
  kind: 'job' | 'project';
  description: string;
  rootDirectory: string;
  schedule: Schedule;
  budget?:
    | {
        tokens?: number | undefined;
        cost?: number | undefined;
      }
    | undefined;
  position?: string | undefined;
  backend?: string | undefined;
  model?: string | undefined;
  connections?:
    | Array<{
        connection: string;
        positions?: Array<string> | undefined;
      }>
    | undefined;
  textRule?: 'anywhere' | 'private' | 'local' | undefined;
  web?: boolean | undefined;
  status: 'on' | 'paused' | 'stopped';
  failures: number;
  nextAt?: string | undefined;
  lastRun?: RoutineRun | undefined;
  createdAt: string;
};

export type RoutineRun = {
  number: number;
  routineId: string;
  dueAt?: string | undefined;
  startedAt: string;
  endedAt?: string | undefined;
  outcome: 'running' | 'completed' | 'failed' | 'cancelled' | 'skipped';
  projectId?: string | undefined;
  note?: string | undefined;
  tokens: number;
  cost: number;
};

export type SavePoint = {
  id: string;
  projectId: string;
  createdAt: string;
  reason: 'start' | 'task' | 'checkpoint' | 'completed' | 'before_restore';
  taskId?: string | undefined;
  checkpoint?: string | undefined;
  restored?: string | undefined;
  files: number;
  leftOut: Array<{
    path: string;
    why: 'large' | 'secret' | 'repository' | 'unreadable';
  }>;
  leftOutCount: number;
  ignored?:
    | {
        changed: Array<string>;
        hidden: Array<{
          path: string;
          files: number;
        }>;
        count: number;
        atLeast?: true | undefined;
      }
    | undefined;
  error?: string | undefined;
};

export type Schedule = {
  at: Array<string>;
  weekdays?:
    | Array<
        | 'sunday'
        | 'monday'
        | 'tuesday'
        | 'wednesday'
        | 'thursday'
        | 'friday'
        | 'saturday'
      >
    | undefined;
  monthDays?: Array<number> | undefined;
};

export type ServiceQuestion = {
  id: string;
  text: string;
  fields: Array<{
    name: string;
    label: string;
    hint?: string | undefined;
    kind: 'text' | 'number' | 'yes-no' | 'choice' | 'choices';
    options?:
      | Array<{
          value: string;
          label: string;
        }>
      | undefined;
    required: boolean;
    usual?: string | number | boolean | Array<string> | undefined;
  }>;
  until: string;
};

export type Settings = {
  settings: {
    /** The file with the names of workers, one per line. */
    names_file: string;
    name_collision_strategy: 'numerical_suffix' | 'random_suffix';
    /** Where the daemon writes its log. A client can name a new or empty folder, or one with only the office's logs, and not one in a project. */
    log_directory: string;
    /** No longer used: what names no backend follows the CEO. */
    default_backend?: string | undefined;
    /** Finds documents for wiki search. The daemon downloads the model from Hugging Face and loads it outside the sandbox, so only choose one you trust. hash needs no model and matches words only. To use one of your own, put its folder in `~/.ai-office/models/`. After the restart all documents are indexed again, and until then search finds less. */
    embedding_model: string;
    default_position_variables?:
      Record<string, Record<string, string>> | undefined;
    /** Set by the upgrade to 0.9.0: what an office from before ran on, so that nothing moves by itself. */
    kept_models?:
      | {
          /** For a CEO whose own ceo.yaml names none */
          ceo?:
            | {
                backend: string;
                model: string;
              }
            | undefined;
          /** For the positions that come with the office; without it they follow the CEO's model */
          positions?:
            | {
                backend: string;
                model: string;
              }
            | undefined;
        }
      | undefined;
    max_concurrent_teams: number;
    max_workers_per_team: number;
    max_total_workers: number;
    execution: {
      /** What runs the code of workers: auto takes Docker, else Podman. disabled runs none. */
      runner: 'auto' | 'docker' | 'podman' | 'bwrap' | 'disabled';
      /** egress lets that code reach the internet, but not your own network or this machine. own_network lets it reach those too, such as your router and other computers. A position can say otherwise. */
      network: 'none' | 'egress' | 'own_network';
      /** Who looks up names for code that may reach the internet only. On: Quad9, a public service, which sees the names; names of devices in your house don't work. Off: the name server this computer uses itself, so your router or provider sees them, and that code can look up the names of devices in your house, but not reach them. */
      quad9: boolean;
      /** The container image it runs in. */
      image: string;
      /** What take_screenshot runs in: an image with Node.js and Chromium. */
      browser_image: string;
      memory_mb: number;
      cpus: number;
      pids: number;
      max_output_bytes: number;
      /** Variables that code gets, as JSON. The values saved are shown as [hidden]; leave those as they are to keep them. */
      env: Record<string, string>;
    };
    web: {
      /** Lets workers open pages on this machine and your local network. */
      allow_private: boolean;
      denylist: Array<string>;
      allowlist: Array<string>;
      max_redirects: number;
      max_bytes: number;
      timeout_ms: number;
      search: {
        service?: 'tavily' | 'brave' | undefined;
        api_key_env?: string | undefined;
      };
    };
    /** After the restart you have two minutes to keep new values. Otherwise the previous ones come back. */
    server: {
      /** The address the office listens on. 127.0.0.1 is only this machine; `0.0.0.0` is every network it is on, and needs `tls` or `trusted_proxy`, and a token for each client. */
      host: string;
      /** 5300 when unset. `AI_OFFICE_PORT` overrides it. */
      port?: number | undefined;
      /** Encrypts connections. The one the office makes is for clients that pin it, such as the CLI and the web server; the paths of your own are on the daemon's machine. */
      tls?:
        | 'self-signed'
        | {
            cert: string;
            key: string;
          }
        | undefined;
      /** A proxy that terminates TLS in front of the office, such as `10.0.0.2` or `10.0.0.0/24`. What it says about who is calling is believed. Unset, that is also believed of this machine, for a local web server, but it does not count as a proxy with TLS. */
      trusted_proxy?: boolean | string | Array<string> | undefined;
      /** Sites whose web pages may call the office, such as `https://app.example`. The web UI needs none. */
      cors_origins: Array<string>;
      /** Most requests per token per minute; 0 for no limit */
      rate_limit_per_minute: number;
      /** How long a client may take to send a request */
      request_timeout_seconds: number;
      /** Names the office and the web UI beside it are reached by, besides localhost and `host`, such as `office.example` */
      allowed_hosts: Array<string>;
      /** Also listen on a Unix socket that only your user can open, and that needs no token: `office.sock` in the office's folder. `config.yaml` can name another path. */
      socket?: boolean | string | undefined;
    };
    turns: {
      lease_seconds: number;
      max_attempts: number;
      mail_batch: number;
      mail_tokens: number;
      aging_per_minute: number;
      backoff_base_ms: number;
      backoff_max_ms: number;
      reply_timeout_seconds: number;
      max_urgent_per_turn: number;
    };
    scheduler: {
      max_parallel_turns: number;
      /** Most sandboxes running at once on this PC, over all projects. Another command waits until one ends. As many as `max_parallel_turns` when unset. */
      max_sandboxes?: number | undefined;
      /** Memory of this PC, in MB, that stays free: another sandbox waits as long as it could take more than that leaves (`execution.memory_mb`). One can always run. 0 turns it off. */
      min_free_memory_mb: number;
    };
    shutdown: {
      timeout_seconds: number;
    };
    stall: {
      minutes: number;
    };
    checkpoints: {
      max_proposed: number;
      default: Array<string>;
    };
    lessons: {
      enabled: boolean;
      /** What drafts them; the CEO's backend when unset. */
      backend?: string | undefined;
      /** The model on it; the CEO's when unset. */
      model?: string | undefined;
      max_per_position: number;
    };
    memory: {
      propose: boolean;
      /** What drafts them; the CEO's backend when unset. */
      backend?: string | undefined;
      /** The model on it; the CEO's when unset. */
      model?: string | undefined;
    };
    privacy: {
      /** Which models may get the text of a new project: any, those on your computer or network and those marked private, or local ones only. Each project can have its own. */
      text_rule: 'anywhere' | 'private' | 'local';
    };
    backups: {
      /** Where backups go: a folder that is there already, such as one on another disk or a cloud drive. Not in or around the office's own folder or a project's. Unset, no backups are made. */
      folder?: string | undefined;
      /** Which to keep. spread: one for each of the last 7 days and the last 12 months, and one for each year. last: the newest ones. custom: your own numbers of days, weeks, months and years. */
      keep: 'spread' | 'last' | 'custom';
      /** How many to keep, with last */
      last: number;
      /** For how many days to keep one each, with custom */
      days: number;
      /** For how many weeks to keep one each, with custom */
      weeks: number;
      /** For how many months to keep one each, with custom */
      months: number;
      /** For how many years to keep one each, with custom */
      years: number;
    };
    git: {
      /** Say below the message of a commit how the office made it */
      sign_off: boolean;
      /** The lines of it, with variables such as {{project.name}}. A line whose variables are all empty is left out. There are: project.id, project.name, routine.name, tasks, workers, models, checks, approved.by, office.version, date, tokens, cost. */
      sign_off_template: string;
      /** Add `Signed-off-by` in your name. In many projects that is a legal statement, by a person: that you may give this code away. */
      signed_off_by: boolean;
    };
    notifications: {
      /** How you are told of each kind: all (a popup and a sound), popup, sound or none (still counted in the title) */
      kinds: {
        /** A team, a plan or extra staff that waits for your approval */
        approvals?: 'all' | 'popup' | 'sound' | 'none' | boolean | undefined;
        /** A question, or a decision that only you can make */
        questions?: 'all' | 'popup' | 'sound' | 'none' | boolean | undefined;
        /** An answer to a message of yours */
        answers?: 'all' | 'popup' | 'sound' | 'none' | boolean | undefined;
        /** A budget that runs low or ran out */
        budgets?: 'all' | 'popup' | 'sound' | 'none' | boolean | undefined;
        /** Work that stands still until you look, such as a backend that is gone or a task that is stuck */
        problems?: 'all' | 'popup' | 'sound' | 'none' | boolean | undefined;
        /** A project that is completed */
        finished?: 'all' | 'popup' | 'sound' | 'none' | boolean | undefined;
        /** A checkpoint that you only want to be told of; one that waits for you is an approval */
        checkpoints?: 'all' | 'popup' | 'sound' | 'none' | boolean | undefined;
        /** A change to .gitignore by a team, as it hides files from the changes and the save points; none also leaves it out of the inbox */
        gitignore?: 'all' | 'popup' | 'sound' | 'none' | boolean | undefined;
        /** What can wait, such as lessons to look at or settings that need a restart */
        other?: 'all' | 'popup' | 'sound' | 'none' | boolean | undefined;
      };
      /** From before 0.9.0, for a kind without a choice */
      ways: {
        /** From before 0.9.0: a popup, for a kind without a choice */
        popup: boolean;
        /** From before 0.9.0: a sound, for a kind without a choice */
        sound: boolean;
        /** From before 0.9.0: does nothing, the title always counts */
        title: boolean;
      };
    };
    desktop: {
      /** The editor that files are opened in, on the office's own computer. The first one found there when unset; `ai-office file editors` lists them. */
      editor?:
        | 'vscode'
        | 'cursor'
        | 'vscodium'
        | 'zed'
        | 'sublime'
        | 'notepadplusplus'
        | 'kate'
        | 'gnome_text_editor'
        | 'gedit'
        | 'textedit'
        | 'notepad'
        | undefined;
    };
    benchmarks: {
      /** Show the benchmark results that others shared. The office fetches them from the website of AI.Office when someone opens the benchmarks, at most once a day, and sends nothing about you or your office. */
      shared: boolean;
    };
    model_calls: {
      max_retries: number;
      backoff_base_ms: number;
      backoff_max_ms: number;
      timeout_seconds: number;
    };
    budgets: {
      project?:
        | {
            tokens?: number | undefined;
            cost?: number | undefined;
          }
        | undefined;
      job: {
        tokens?: number | undefined;
        cost?: number | undefined;
      };
      daily?:
        | {
            tokens?: number | undefined;
            cost?: number | undefined;
          }
        | undefined;
      warn_at: number;
      turn: {
        max_steps?: number | undefined;
        max_tokens: number;
      };
    };
    context: {
      /** Summarises old conversation; the CEO's when unset (the worker's own in an office from before 0.9.0). A small model is enough, and costs less. */
      summary_backend?: string | undefined;
      /** The model on it; the CEO's when unset. */
      summary_model?: string | undefined;
      max_summary_chars: number;
      max_entry_chars: number;
    };
    /** Folders on the daemon's machine that a new project must be in; your home folder when unset. Projects you already have stay where they are. */
    workspace_roots?: Array<string> | undefined;
    features?:
      | {
          auto_terminate_idle_workers: boolean;
          idle_timeout_minutes: number;
          require_plan_approval: boolean;
          require_team_approval: boolean;
        }
      | undefined;
    logging?:
      | {
          level: 'error' | 'warn' | 'info' | 'debug';
          format: 'json' | 'text';
          retention_days: number;
        }
      | undefined;
  };
  restart: {
    needed: boolean;
    keys: Array<string>;
  };
  restartOnly: Array<string>;
  fileOnly: Array<string>;
  localModels: Array<string>;
  serverTrial?:
    | {
        until: string;
      }
    | undefined;
};

export type SignIn = {
  id: string;
  state: 'waiting' | 'done' | 'failed';
  problem?: string | undefined;
  missing?: Array<string> | undefined;
};

export type Snapshot = {
  seq: number;
  projects: Array<Project>;
  workers: Array<SnapshotWorker>;
  /** The CEO, which is not one of the workers; left out for a token limited to projects */
  ceo?: CeoState | undefined;
  queues?:
    | {
        ceo: number;
        user: number;
      }
    | undefined;
};

export type SnapshotWorker = {
  id: string;
  name: string;
  position: string;
  /** Whether it manages its project or works in it */
  role: 'worker' | 'project_manager';
  /** The project it works on */
  projectId?: string | undefined;
  /** Its team in that project */
  team?: string | undefined;
  /** The part of the work it takes on in its team */
  workstream?: string | undefined;
  /** Whether it leads its team */
  lead?: boolean | undefined;
  backend: string;
  model: string;
  status?: string | undefined;
  waitReason: string | null;
  queueDepth: number;
};

export type StaffRequest = {
  id: string;
  projectId: string;
  positionId: string;
  count: number;
  reason: string;
  requestedBy: string;
  replaces?: string | undefined;
  lead: boolean;
  workstream?: string | undefined;
  status: 'proposed' | 'approved' | 'rejected';
  createdAt: string;
  updatedAt: string;
};

export type Success = {
  success: true;
};

export type Task = {
  id: string;
  projectId: string;
  workstream?: string | undefined;
  title: string;
  description: string;
  owner?: string | undefined;
  status:
    | 'todo'
    | 'ready'
    | 'in_progress'
    | 'blocked'
    | 'review'
    | 'done'
    | 'cancelled';
  dependsOn: Array<string>;
  definitionOfDone: string;
  note?: string | undefined;
  checks?: Array<string> | undefined;
  checkRun?:
    | {
        at: string;
        results: Array<CheckResult>;
        bounces: number;
      }
    | undefined;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type Team = {
  projectId: string;
  status: 'proposed' | 'approved' | 'active' | 'disbanded';
  proposal?:
    | {
        slots: Array<TeamSlot>;
        budget?: ProjectBudget | undefined;
      }
    | undefined;
  workstreams?:
    | Array<{
        name: string;
        managerId: string;
        workerIds: Array<string>;
      }>
    | undefined;
};

export type TeamMember = {
  id: string;
  name: string;
  position: string;
  /** Whether it manages its project or works in it */
  role: 'worker' | 'project_manager';
  /** The project it works on */
  projectId?: string | undefined;
  /** Its team in that project */
  team?: string | undefined;
  /** The part of the work it takes on in its team */
  workstream?: string | undefined;
  /** Whether it leads its team */
  lead?: boolean | undefined;
  backend: string;
  model: string;
  status?: string | undefined;
  waitReason: string | null;
  /** What it was called by id before it left and came back */
  earlierIds: Array<string>;
};

export type TeamProposal = {
  projectId: string;
  teamId: string;
  status: string;
  project_managers: number;
  slots: Array<TeamSlot>;
  budget?: ProjectBudget | undefined;
  smallJob?: true | undefined;
};

export type TeamSlot = {
  slot_id: string;
  role: 'worker' | 'project_manager';
  template_id: string;
  template_version: string;
  variables: Record<string, string>;
  backend: string;
  model: string;
  reason: string;
  network?: 'egress' | 'own_network' | undefined;
};

export type ThisPhone = {
  publicKey: string;
  phone?: Phone | undefined;
};

export type Thread = {
  threadId: string;
  subject: string;
  participants: Array<string>;
  messages: number;
  open: number;
  startedAt: string;
  lastAt: string;
};

export type Token = {
  id: string;
  name: string;
  scopes: Array<'read' | 'interact' | 'approve' | 'admin'>;
  projects?: Array<string> | undefined;
  bootstrap: boolean;
  createdAt: string;
  lastUsedAt?: string | undefined;
  expiresAt?: string | undefined;
  revokedAt?: string | undefined;
};

export type Usage = {
  totals: {
    /** Model calls: one agent loop each, which may make several requests */
    calls: number;
    /** Requests sent to the model: the steps of those calls */
    requests: number;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    cost: number;
  };
  groups: Array<{
    /** Model calls: one agent loop each, which may make several requests */
    calls: number;
    /** Requests sent to the model: the steps of those calls */
    requests: number;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    cost: number;
    backend: string;
    model: string;
    projectId?: string | undefined;
  }>;
  budget?:
    | {
        limit: {
          tokens?: number | undefined;
          cost?: number | undefined;
          workerTokens?: number | undefined;
        };
        spent: Array<{
          scope: string;
          limit: number;
          used: number;
          workerId?: string | undefined;
        }>;
      }
    | undefined;
};

export type VerifyResult = {
  ok: boolean;
  count: number;
  head?: string | undefined;
  seq?: number | undefined;
  reason?: string | undefined;
};

export type WebSearch = {
  service: 'tavily' | 'brave' | null;
  key_source: 'env' | 'secret' | 'none';
  key_env?: string | undefined;
  services: Array<{
    id: 'tavily' | 'brave';
    name: string;
    env: string;
    env_set: boolean;
    key_stored: boolean;
    keys_url: string;
  }>;
};

export type Worker = {
  id: string;
  name: string;
  position: string;
  /** Whether it manages its project or works in it */
  role: 'worker' | 'project_manager';
  /** The project it works on */
  projectId?: string | undefined;
  /** Its team in that project */
  team?: string | undefined;
  /** The part of the work it takes on in its team */
  workstream?: string | undefined;
  /** Whether it leads its team */
  lead?: boolean | undefined;
  backend: string;
  model: string;
  status?: string | undefined;
  waitReason: string | null;
};

export type WorkerNames = {
  names: Array<string>;
};

export type GetHealthResponse = {
  status: 'ok';
};

export type GetOpenapiJsonResponse = Record<string, unknown>;

export type GetOfficeStatusResponse = OfficeStatus;

export type GetOfficeExecutionResponse = ExecutionStatus;

export type GetOfficeCeoQueueQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetOfficeCeoQueueResponse = {
  items: Array<QueuedMessage>;
  nextCursor?: string | undefined;
};

export type GetOfficeLogsQuery = {
  lines?: number | undefined;
  after?: string | undefined;
};

export type GetOfficeLogsResponse = Logs;

export type GetOfficeDoctorResponse = Diagnosis;

export type PostOfficeStopResponse = {
  message: string;
  pid: number;
  shutdownSeconds: number;
};

export type PostOfficeRestartBody = {
  when?: 'quiet' | 'now' | undefined;
};

export type PostOfficeRestartResponse = {
  message: string;
  when: 'quiet' | 'now';
};

export type DeleteOfficeRestartResponse = {
  message: string;
};

export type GetUsageQuery = {
  project?: string | undefined;
  worker?: string | undefined;
  since?: string | undefined;
};

export type GetUsageResponse = Usage;

export type PostAuthSessionBody = {
  token?: string | undefined;
  code?: string | undefined;
  remember?: boolean | undefined;
};

export type PostAuthSessionResponse = {
  name: string;
  scopes: Array<'read' | 'interact' | 'approve' | 'admin'>;
  expiresIn: number;
};

export type DeleteAuthSessionResponse = Success;

export type PatchAuthSessionBody = {
  onComputer: boolean;
};

export type PatchAuthSessionResponse = Success;

export type GetAuthSessionsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetAuthSessionsResponse = {
  items: Array<BrowserSession>;
  nextCursor?: string | undefined;
};

export type DeleteAuthSessionsByIdResponse = Success;

export type PostAuthSignInLinkBody = {
  remember?: boolean | undefined;
  /** What `POST /desktop/proof` wrote in the office's home, if the browser is opened on the office's own computer. It may then open files there. */
  proof?: string | undefined;
};

export type PostAuthSignInLinkResponse = {
  code: string;
  expiresIn: number;
};

export type PostAuthStreamTicketResponse = {
  ticket: string;
  expiresIn: number;
};

export type GetTokensQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetTokensResponse = {
  items: Array<Token>;
  nextCursor?: string | undefined;
};

export type PostTokensBody = {
  name: string;
  scopes: Array<'read' | 'interact' | 'approve' | 'admin'>;
  projects?: Array<string> | undefined;
  expiresAt?: string | undefined;
};

export type PostTokensResponse = {
  id: string;
  name: string;
  scopes: Array<'read' | 'interact' | 'approve' | 'admin'>;
  projects?: Array<string> | undefined;
  bootstrap: boolean;
  createdAt: string;
  lastUsedAt?: string | undefined;
  expiresAt?: string | undefined;
  revokedAt?: string | undefined;
  token: string;
};

export type DeleteTokensByIdResponse = Success;

export type GetEventsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
  project?: string | undefined;
  worker?: string | undefined;
  types?: string | undefined;
  since?: number | undefined;
  last?: number | undefined;
};

export type GetEventsResponse = {
  items: Array<ApiEvent>;
  nextCursor?: string | undefined;
};

export type GetEventsLogQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
  project?: string | undefined;
  types?: string | undefined;
  since?: number | undefined;
  /** `newest` pages back from the latest event; its cursor then means before */
  order?: 'oldest' | 'newest' | undefined;
};

export type GetEventsLogResponse = {
  items: Array<LogEntry>;
  nextCursor?: string | undefined;
};

export type GetEventsVerifyResponse = VerifyResult;

export type GetOfficeSnapshotResponse = Snapshot;

export type GetProjectsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetProjectsResponse = {
  items: Array<Project>;
  nextCursor?: string | undefined;
};

export type PostProjectsBody = {
  description: string;
  name?: string | undefined;
  rootDirectory: string;
  acceptOfficeFiles?: boolean | undefined;
  checkpoints?:
    | Array<{
        kind: 'own' | 'design' | 'milestones' | 'result' | 'cost';
        text?: string | undefined;
        amount?: number | undefined;
        approval?: boolean | undefined;
      }>
    | undefined;
  maxCheckpoints?: number | undefined;
  connections?:
    | Array<{
        connection: string;
        positions?: Array<string> | undefined;
      }>
    | undefined;
  web?: boolean | undefined;
  textRule?: 'anywhere' | 'private' | 'local' | undefined;
  withoutMemory?: boolean | undefined;
  files?: Array<string> | undefined;
};

export type PostProjectsResponse = {
  projectId: string;
  projectUrl: string;
};

export type GetProjectsResultsQuery = {
  all?: 'true' | 'false' | undefined;
};

export type GetProjectsResultsResponse = ProjectResults;

export type GetProjectsByIdResponse = Project;

export type PatchProjectsByIdBody = {
  name?: string | undefined;
  description?: string | undefined;
  rootDirectory?: string | undefined;
  acceptOfficeFiles?: boolean | undefined;
  draftLessons?: boolean | null | undefined;
  withoutMemory?: boolean | undefined;
  textRule?: 'anywhere' | 'private' | 'local' | undefined;
  withoutSignOff?: boolean | undefined;
  maxCheckpoints?: number | null | undefined;
};

export type PatchProjectsByIdResponse = Project;

export type DeleteProjectsByIdResponse = Success;

export type GetProjectsByIdHiddenResponse = HiddenFiles;

export type DeleteProjectsByIdHiddenQuery = {
  target: string;
};

export type DeleteProjectsByIdHiddenResponse = HiddenFiles;

export type PutProjectsByIdBudgetBody = {
  tokens?: number | undefined;
  cost?: number | undefined;
  workerTokens?: number | undefined;
};

export type PutProjectsByIdBudgetResponse = Project;

export type PostProjectsByIdPauseResponse = Project;

export type PostProjectsByIdCancelResponse = Project;

export type PostProjectsByIdArchiveResponse = Project;

export type PostProjectsByIdAcceptResponse = Project;

export type PostProjectsByIdChangeBody = {
  change: string;
  more?:
    | {
        tokens?: number | undefined;
        cost?: number | undefined;
      }
    | undefined;
  files?: Array<string> | undefined;
};

export type PostProjectsByIdChangeResponse = ChangeAsked;

export type PostProjectsByIdResumeResponse = Success;

export type PostProjectsByIdReEvaluateResponse = Success;

export type PostProjectsByIdApprovePlanBody = {
  budget?:
    | {
        tokens?: number | undefined;
        cost?: number | undefined;
        workerTokens?: number | undefined;
      }
    | undefined;
  plan?: string | undefined;
};

export type PostProjectsByIdApprovePlanResponse = Success;

export type GetProjectsByIdPlanResponse = Plan;

export type GetProjectsByIdAnswersResponse = ProjectAnswers;

export type PostProjectsByIdAnswersBody = {
  question: string;
  answer: string;
  files?: Array<string> | undefined;
};

export type PostProjectsByIdAnswersResponse = ProjectAnswers;

export type PostProjectsByIdDismissAmbiguityBody = {
  ambiguity: string;
};

export type PostProjectsByIdDismissAmbiguityResponse = ProjectAnswers;

export type PostProjectsByIdRejectPlanBody = {
  reason: string;
  plan?: string | undefined;
};

export type PostProjectsByIdRejectPlanResponse = Success;

export type PostProjectsByIdTasksByTaskIdCancelResponse = Task;

export type PostProjectsByIdChecksByCheckIdAcceptScriptResponse =
  AcceptedScripts;

export type GetProjectsByIdTeamResponse = Team;

export type PatchProjectsByIdTeamBody = {
  status: string;
};

export type PatchProjectsByIdTeamResponse = Team;

export type GetProjectsByIdTeamProposalResponse = TeamProposal;

export type PatchProjectsByIdTeamProposalBody = {
  operations: Array<
    | {
        op: 'set_template';
        slot_id: string;
        template_id?: string | undefined;
        template?: string | undefined;
      }
    | {
        op: 'set_variables';
        slot_id: string;
        variables: Record<string, string>;
      }
    | {
        op: 'set_model';
        slot_id: string;
        backend?: string | undefined;
        model?: string | undefined;
      }
    | {
        op: 'add_slot';
        template_id?: string | undefined;
        template?: string | undefined;
        variables?: Record<string, string> | undefined;
        reason?: string | undefined;
      }
    | {
        op: 'remove_slot';
        slot_id: string;
      }
    | {
        op: 'set_pm_count';
        count: number;
      }
    | {
        op: 'set_budget';
        budget: {
          tokens?: number | undefined;
          cost?: number | undefined;
          workerTokens?: number | undefined;
        };
      }
  >;
  dry_run?: boolean | undefined;
};

export type PatchProjectsByIdTeamProposalResponse = TeamProposal;

export type PostProjectsByIdTeamProposalApproveBody = {
  budget?:
    | {
        tokens?: number | undefined;
        cost?: number | undefined;
        workerTokens?: number | undefined;
      }
    | undefined;
};

export type PostProjectsByIdTeamProposalApproveResponse = Success;

export type PostProjectsByIdTeamProposalRejectBody = {
  reason?: string | undefined;
};

export type PostProjectsByIdTeamProposalRejectResponse = Success;

export type GetProjectsByIdTasksQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetProjectsByIdTasksResponse = {
  items: Array<Task>;
  nextCursor?: string | undefined;
};

export type GetProjectsByIdMessagesQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
  template?: string | undefined;
};

export type GetProjectsByIdMessagesResponse = {
  items: Array<Report>;
  nextCursor?: string | undefined;
};

export type GetStaffRequestsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
  status?: 'proposed' | 'approved' | 'rejected' | undefined;
  project?: string | undefined;
};

export type GetStaffRequestsResponse = {
  items: Array<StaffRequest>;
  nextCursor?: string | undefined;
};

export type GetStaffRequestsByIdResponse = StaffRequest;

export type PostStaffRequestsByIdApproveResponse = Success;

export type PostStaffRequestsByIdRejectResponse = Success;

export type PostUploadsBody = Uint8Array<ArrayBuffer> | Blob;

export type PostUploadsQuery = {
  name: string;
  for: 'project' | 'job' | 'change' | 'answer' | 'message';
  project?: string | undefined;
  position?: string | undefined;
};

export type PostUploadsResponse = {
  id: string;
  name: string;
  type: string;
  bytes: number;
  width?: number | undefined;
  height?: number | undefined;
  path?: string | undefined;
  createdAt: string;
  warnings: Array<string>;
};

export type PutUploadsByIdCopyBody = Uint8Array<ArrayBuffer> | Blob;

export type PutUploadsByIdCopyResponse = Attachment;

export type DeleteUploadsByIdResponse = Success;

export type GetProjectsByIdAttachmentsResponse = {
  items: Array<Attachment>;
};

export type DeleteProjectsByIdAttachmentsByFileIdResponse = Success;

export type GetUploadsModelsQuery = {
  for: 'project' | 'job' | 'change' | 'answer' | 'message';
  project?: string | undefined;
  position?: string | undefined;
  backend?: string | undefined;
  model?: string | undefined;
};

export type GetUploadsModelsResponse = {
  items: Array<{
    who: string;
    model: string;
    sees: boolean;
  }>;
};

export type PostJobsBody = {
  description: string;
  name?: string | undefined;
  rootDirectory: string;
  position?: string | undefined;
  backend?: string | undefined;
  model?: string | undefined;
  budget?:
    | {
        tokens?: number | undefined;
        cost?: number | undefined;
      }
    | undefined;
  connections?:
    | Array<{
        connection: string;
        positions?: Array<string> | undefined;
      }>
    | undefined;
  web?: boolean | undefined;
  textRule?: 'anywhere' | 'private' | 'local' | undefined;
  acceptOfficeFiles?: boolean | undefined;
  withoutMemory?: boolean | undefined;
  files?: Array<string> | undefined;
};

export type PostJobsResponse = Project;

export type PostJobsByIdContinueBody = {
  note?: string | undefined;
  more?:
    | {
        tokens?: number | undefined;
        cost?: number | undefined;
      }
    | undefined;
  files?: Array<string> | undefined;
};

export type PostJobsByIdContinueResponse = Project;

export type PostJobsByIdToProjectResponse = Project;

export type PostProjectsByIdToJobResponse = Project;

export type GetRoutinesQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetRoutinesResponse = {
  items: Array<Routine>;
  nextCursor?: string | undefined;
};

export type PostRoutinesBody = {
  name: string;
  kind?: 'job' | 'project' | undefined;
  description: string;
  rootDirectory: string;
  schedule: Schedule;
  budget?:
    | {
        tokens?: number | undefined;
        cost?: number | undefined;
      }
    | undefined;
  position?: string | undefined;
  backend?: string | undefined;
  model?: string | undefined;
  connections?:
    | Array<{
        connection: string;
        positions?: Array<string> | undefined;
      }>
    | undefined;
  web?: boolean | undefined;
  textRule?: 'anywhere' | 'private' | 'local' | undefined;
  acceptOfficeFiles?: boolean | undefined;
};

export type PostRoutinesResponse = Routine;

export type GetRoutinesByIdResponse = Routine;

export type PatchRoutinesByIdBody = {
  name?: string | undefined;
  description?: string | undefined;
  rootDirectory?: string | undefined;
  schedule?: Schedule | undefined;
  budget?:
    | {
        tokens?: number | null | undefined;
        cost?: number | null | undefined;
      }
    | null
    | undefined;
  position?: string | null | undefined;
  backend?: string | null | undefined;
  model?: string | null | undefined;
  connections?:
    | Array<{
        connection: string;
        positions?: Array<string> | undefined;
      }>
    | null
    | undefined;
  web?: boolean | undefined;
  textRule?: 'anywhere' | 'private' | 'local' | null | undefined;
  acceptOfficeFiles?: boolean | undefined;
};

export type PatchRoutinesByIdResponse = Routine;

export type DeleteRoutinesByIdResponse = Success;

export type GetRoutinesByIdRunsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetRoutinesByIdRunsResponse = {
  items: Array<RoutineRun>;
  nextCursor?: string | undefined;
};

export type PostRoutinesByIdPauseResponse = Routine;

export type PostRoutinesByIdResumeBody = {
  acceptOfficeFiles?: boolean | undefined;
};

export type PostRoutinesByIdResumeResponse = Routine;

export type PostRoutinesByIdRunBody = {
  acceptOfficeFiles?: boolean | undefined;
};

export type PostRoutinesByIdRunResponse = RoutineRun;

export type GetConnectionCallsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetConnectionCallsResponse = {
  items: Array<ConnectionCall>;
  nextCursor?: string | undefined;
};

export type GetConnectionCallsByIdResponse = ConnectionCall;

export type PostConnectionCallsByIdAllowBody = {
  remember?: boolean | undefined;
};

export type PostConnectionCallsByIdAllowResponse = ConnectionCall;

export type PostConnectionCallsByIdRefuseBody = {
  why?: string | undefined;
  remember?: boolean | undefined;
};

export type PostConnectionCallsByIdRefuseResponse = ConnectionCall;

export type PostConnectionCallsByIdAnswerBody = {
  question: string;
  yes: boolean;
  values?:
    Record<string, string | number | boolean | Array<string>> | undefined;
};

export type PostConnectionCallsByIdAnswerResponse = ConnectionCall;

export type GetConnectionsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetConnectionsResponse = {
  items: Array<McpConnection>;
  nextCursor?: string | undefined;
};

export type PostConnectionsBody = {
  id: string;
  service?: 'github' | 'gitlab' | 'gmail' | 'google-calendar' | undefined;
  url?: string | undefined;
  local?: boolean | undefined;
  sending?: boolean | undefined;
  api_key?: string | undefined;
  api_key_env?: string | undefined;
};

export type PostConnectionsResponse = McpConnection;

export type GetConnectionServicesResponse = {
  services: Array<ConnectionService>;
};

export type GetConnectionsByIdResponse = McpConnection;

export type PatchConnectionsByIdBody = {
  api_key?: string | undefined;
  api_key_env?: string | undefined;
};

export type PatchConnectionsByIdResponse = McpConnection;

export type DeleteConnectionsByIdResponse = Success;

export type PostConnectionsByIdCheckResponse = McpConnection;

export type PutConnectionsByIdToolsBody = {
  tools: Array<{
    name: string;
    on: boolean;
    version?: string | undefined;
    ask?: boolean | undefined;
  }>;
};

export type PutConnectionsByIdToolsResponse = McpConnection;

export type GetProjectsByIdConnectionsResponse = ProjectConnections;

export type PutProjectsByIdConnectionsBody = {
  connections: Array<{
    connection: string;
    positions?: Array<string> | undefined;
  }>;
  web: boolean;
};

export type PutProjectsByIdConnectionsResponse = ProjectConnections;

export type GetProjectsByIdOutgoingQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetProjectsByIdOutgoingResponse = {
  items: Array<Outgoing>;
  nextCursor?: string | undefined;
};

export type PostConnectionsSignInBody = {
  id: string;
  service?: 'github' | 'gitlab' | 'gmail' | 'google-calendar' | undefined;
  sending?: boolean | undefined;
  client_id?: string | undefined;
  client_secret?: string | undefined;
};

export type PostConnectionsSignInResponse = {
  id: string;
  address: string;
};

export type GetConnectionsSignInByIdResponse = SignIn;

export type PostConnectionsSignInByIdFinishBody = {
  address: string;
};

export type PostConnectionsSignInByIdFinishResponse = SignIn;

export type DeleteGoogleClientResponse = Success;

export type GetProjectsByIdFilesQuery = {
  folder?: string | undefined;
  at?: string | undefined;
};

export type GetProjectsByIdFilesResponse = FolderListing;

export type GetProjectsByIdFilesTextQuery = {
  path: string;
  at?: string | undefined;
};

export type GetProjectsByIdFilesTextResponse = FileText;

export type GetProjectsByIdFilesDownloadQuery = {
  path: string;
  at?: string | undefined;
};

export type GetProjectsByIdFilesDownloadResponse = FileDownload;

export type GetProjectsByIdChangesDownloadQuery = {
  from?: string | undefined;
  to?: string | undefined;
  file?: string | undefined;
};

export type GetProjectsByIdChangesDownloadResponse = FileDownload;

export type GetProjectsByIdSavePointsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetProjectsByIdSavePointsResponse = {
  items: Array<SavePoint>;
  nextCursor?: string | undefined;
};

export type GetProjectsByIdChangesQuery = {
  from?: string | undefined;
  to?: string | undefined;
  file?: string | undefined;
  patch?: 'true' | 'false' | undefined;
};

export type GetProjectsByIdChangesResponse = FileChanges;

export type GetProjectsByIdSavePointsBySavePointPreviewResponse =
  RestorePreview;

export type PostProjectsByIdSavePointsBySavePointRestoreBody = {
  version: string;
};

export type PostProjectsByIdSavePointsBySavePointRestoreResponse = Restored;

export type GetProjectsByIdCheckpointsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetProjectsByIdCheckpointsResponse = {
  items: Array<Checkpoint>;
  nextCursor?: string | undefined;
};

export type PostProjectsByIdCheckpointsBody = {
  kind: 'own' | 'design' | 'milestones' | 'result' | 'cost';
  text?: string | undefined;
  amount?: number | undefined;
  approval?: boolean | undefined;
};

export type PostProjectsByIdCheckpointsResponse = Checkpoint;

export type PatchProjectsByIdCheckpointsByCheckpointBody = {
  text?: string | undefined;
  amount?: number | undefined;
  approval?: boolean | undefined;
  after?: Array<string> | undefined;
  meanwhile?: Array<string> | undefined;
};

export type PatchProjectsByIdCheckpointsByCheckpointResponse = Checkpoint;

export type DeleteProjectsByIdCheckpointsByCheckpointResponse = Success;

export type PostProjectsByIdCheckpointsByCheckpointApproveBody = {
  reachedAt?: string | undefined;
};

export type PostProjectsByIdCheckpointsByCheckpointApproveResponse = Checkpoint;

export type PostProjectsByIdCheckpointsByCheckpointChangeBody = {
  change: string;
  reachedAt?: string | undefined;
};

export type PostProjectsByIdCheckpointsByCheckpointChangeResponse = {
  checkpoint: Checkpoint;
  taskId: string;
};

export type PostProjectsByIdCheckpointsByCheckpointStopBody = {
  reachedAt?: string | undefined;
};

export type PostProjectsByIdCheckpointsByCheckpointStopResponse = Checkpoint;

export type GetDesktopResponse = Desktop;

export type PostDesktopProofResponse = {
  expiresIn: number;
};

export type PostProjectsByIdFilesShowBody = {
  path?: string | undefined;
  /** What `POST /desktop/proof` wrote in the office's home. Without it only a browser that is marked as being on the office's computer may. */
  proof?: string | undefined;
};

export type PostProjectsByIdFilesShowResponse = {
  program: string;
};

export type PostProjectsByIdFilesEditBody = {
  path: string;
  /** Another editor than the one in the settings. */
  editor?:
    | 'vscode'
    | 'cursor'
    | 'vscodium'
    | 'zed'
    | 'sublime'
    | 'notepadplusplus'
    | 'kate'
    | 'gnome_text_editor'
    | 'gedit'
    | 'textedit'
    | 'notepad'
    | undefined;
  /** What `POST /desktop/proof` wrote in the office's home. Without it only a browser that is marked as being on the office's computer may. */
  proof?: string | undefined;
};

export type PostProjectsByIdFilesEditResponse = {
  program: string;
};

export type PostProjectsByIdChangesEditBody = {
  from?: string | undefined;
  to?: string | undefined;
  file?: string | undefined;
  /** Another editor than the one in the settings. */
  editor?:
    | 'vscode'
    | 'cursor'
    | 'vscodium'
    | 'zed'
    | 'sublime'
    | 'notepadplusplus'
    | 'kate'
    | 'gnome_text_editor'
    | 'gedit'
    | 'textedit'
    | 'notepad'
    | undefined;
  /** What `POST /desktop/proof` wrote in the office's home. Without it only a browser that is marked as being on the office's computer may. */
  proof?: string | undefined;
};

export type PostProjectsByIdChangesEditResponse = {
  program: string;
};

export type GetFoldersQuery = {
  path?: string | undefined;
};

export type GetFoldersResponse = Folder;

export type PostFoldersBody = {
  path: string;
  git?: boolean | undefined;
};

export type PostFoldersResponse = Folder;

export type GetProjectsByIdNotesQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetProjectsByIdNotesResponse = {
  items: Array<Notes>;
  nextCursor?: string | undefined;
};

export type GetProjectsByIdNotesByNotesResponse = NotesDetail;

export type GetCeoResponse = CeoModel;

export type PatchCeoBody = {
  backend?: string | undefined;
  model?: string | undefined;
};

export type PatchCeoResponse = CeoModel;

export type GetWorkersQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetWorkersResponse = {
  items: Array<Worker>;
  nextCursor?: string | undefined;
};

export type GetProjectsByIdWorkersQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetProjectsByIdWorkersResponse = {
  items: Array<TeamMember>;
  nextCursor?: string | undefined;
};

export type GetWorkersByIdResponse = Worker;

export type PatchWorkersByIdBody = {
  backend?: string | undefined;
  model?: string | undefined;
};

export type PatchWorkersByIdResponse = Worker;

export type GetWorkersByIdQueueQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetWorkersByIdQueueResponse = {
  items: Array<QueuedMessage>;
  nextCursor?: string | undefined;
};

export type GetWorkersByIdHistoryQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
  last?: number | undefined;
};

export type GetWorkersByIdHistoryResponse = {
  items: Array<HistoryEntry>;
  nextCursor?: string | undefined;
  worker: {
    id: string;
    name: string;
    position: string;
    status: string;
  };
};

export type PostWorkersByIdReloadResponse = {
  id: string;
  from?: string | undefined;
  to: string;
  moved: boolean;
};

export type PostWorkersByIdPauseResponse = {
  success: true;
  id: string;
};

export type PostWorkersByIdResumeResponse = {
  success: true;
  id: string;
};

export type PostWorkersByIdTerminateResponse = {
  success: true;
  id: string;
};

export type GetMessagesQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
  project?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  intent?: string | undefined;
  status?: string | undefined;
  thread?: string | undefined;
  template?: string | undefined;
  last?: number | undefined;
};

export type GetMessagesResponse = {
  items: Array<Message>;
  nextCursor?: string | undefined;
};

export type PostMessagesBody = {
  to: string;
  subject: string;
  markdown: string;
  intent?: 'inform' | 'request' | 'delegate' | 'response' | undefined;
  projectId?: string | undefined;
  replyTo?: string | undefined;
  priority?: number | undefined;
  files?: Array<string> | undefined;
};

export type PostMessagesResponse = {
  id: string;
  threadId: string;
};

export type GetMessagesBoardQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
  project: string;
};

export type GetMessagesBoardResponse = {
  items: Array<Thread>;
  nextCursor?: string | undefined;
};

export type GetMessagesByIdResponse = Message;

export type GetInboxQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetInboxResponse = {
  items: Array<InboxItem>;
  nextCursor?: string | undefined;
};

export type GetInboxByIdResponse = InboxItem;

export type PostInboxByIdRespondBody = {
  response: string;
  files?: Array<string> | undefined;
};

export type PostInboxByIdRespondResponse = Success;

export type PostInboxByIdDismissResponse = Success;

export type GetNotificationsResponse = Notifications;

export type GetNotificationsPhoneResponse = ThisPhone;

export type PutNotificationsPhoneBody = {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
};

export type PutNotificationsPhoneResponse = Success;

export type DeleteNotificationsPhoneResponse = Success;

export type PostNotificationsPhoneTestResponse = PhoneTest;

export type GetNotificationsPhonesQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetNotificationsPhonesResponse = {
  items: Array<Phone>;
  nextCursor?: string | undefined;
};

export type PostNotificationsPhonesByIdTestResponse = PhoneTest;

export type DeleteNotificationsPhonesByIdResponse = Success;

export type GetPositionsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
  project?: string | undefined;
};

export type GetPositionsResponse = {
  items: Array<Position>;
  nextCursor?: string | undefined;
  invalid: Array<InvalidTemplate>;
};

export type PostPositionsBody = {
  yaml: string;
  overwrite?: boolean | undefined;
};

export type PostPositionsQuery = {
  confirm?: string | undefined;
};

export type PostPositionsResponse = Position;

export type PutPositionsByIdBody = {
  yaml: string;
};

export type PutPositionsByIdQuery = {
  confirm?: string | undefined;
};

export type PutPositionsByIdResponse = PositionDetail;

export type GetPositionsByIdQuery = {
  project?: string | undefined;
};

export type GetPositionsByIdResponse = PositionDetail;

export type PostPositionsByIdOwnNetworkBody = {
  version: string;
};

export type PostPositionsByIdOwnNetworkQuery = {
  project?: string | undefined;
};

export type PostPositionsByIdOwnNetworkResponse = Position;

export type DeletePositionsByIdOwnNetworkQuery = {
  project?: string | undefined;
};

export type DeletePositionsByIdOwnNetworkResponse = Position;

export type GetPlaybooksQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
  project?: string | undefined;
};

export type GetPlaybooksResponse = {
  items: Array<Playbook>;
  nextCursor?: string | undefined;
  invalid: Array<InvalidTemplate>;
  shadowed: Array<InvalidTemplate>;
  missing: Array<MissingPlaybooks>;
};

export type GetPlaybooksByIdQuery = {
  project?: string | undefined;
};

export type GetPlaybooksByIdResponse = PlaybookDetail;

export type GetLessonsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
  project?: string | undefined;
};

export type GetLessonsResponse = {
  items: Array<Lesson>;
  nextCursor?: string | undefined;
  maxPerPosition: number;
};

export type PostLessonsBody = {
  position: string;
  text: string;
  replaces?: Array<string> | undefined;
};

export type PostLessonsQuery = {
  project?: string | undefined;
};

export type PostLessonsResponse = Lesson;

export type GetLessonsProposalsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
  project?: string | undefined;
};

export type GetLessonsProposalsResponse = {
  items: Array<LessonProposal>;
  nextCursor?: string | undefined;
};

export type PostLessonsProposalsByIdApproveBody = {
  text?: string | undefined;
  replaces?: Array<string> | undefined;
  level?: 'user' | 'project' | undefined;
};

export type PostLessonsProposalsByIdApproveResponse = Lesson;

export type PostLessonsProposalsByIdRejectResponse = LessonProposal;

export type PatchLessonsByIdBody = {
  text: string;
};

export type PatchLessonsByIdQuery = {
  project?: string | undefined;
};

export type PatchLessonsByIdResponse = Lesson;

export type DeleteLessonsByIdQuery = {
  project?: string | undefined;
};

export type DeleteLessonsByIdResponse = Lesson;

export type GetMemoryResponse = {
  items: Array<MemoryFact>;
  max: number;
};

export type PostMemoryBody = {
  text: string;
};

export type PostMemoryResponse = MemoryFact;

export type PatchMemoryByIdBody = {
  text: string;
};

export type PatchMemoryByIdResponse = MemoryFact;

export type DeleteMemoryByIdResponse = Success;

export type GetMemoryProposalsResponse = {
  items: Array<MemoryProposal>;
  enabled: boolean;
};

export type PostMemoryProposalsByIdApproveBody = {
  text?: string | undefined;
};

export type PostMemoryProposalsByIdApproveResponse = MemoryFact;

export type PostMemoryProposalsByIdRejectResponse = Success;

export type GetProjectsByIdCommitsResponse = {
  items: Array<ProjectCommit>;
};

export type PostProjectsByIdCommitsBody = {
  branch?: string | undefined;
  files?: Array<string> | undefined;
  message: string;
  version: string;
};

export type PostProjectsByIdCommitsResponse = ProjectCommit;

export type PostProjectsByIdCommitsPreviewBody = {
  branch?: string | undefined;
  files?: Array<string> | undefined;
};

export type PostProjectsByIdCommitsPreviewResponse = CommitPreview;

export type GetProjectsByIdCommitsPushQuery = {
  commit?: string | undefined;
};

export type GetProjectsByIdCommitsPushResponse = PushPreview;

export type PostProjectsByIdCommitsByCommitPushBody = {
  remote: string;
  url: string;
};

export type PostProjectsByIdCommitsByCommitPushResponse = ProjectCommit;

export type GetBenchmarksQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetBenchmarksResponse = {
  items: Array<Benchmark>;
  nextCursor?: string | undefined;
  invalid: Array<{
    file: string;
    error: string;
  }>;
  shared: {
    enabled: boolean;
    checkedAt?: string | undefined;
    newer: number;
    error?: string | undefined;
  };
};

export type GetBenchmarksByIdShareResponse = BenchmarkShare;

export type GetBenchmarkComparisonsResponse = BenchmarkVerdicts;

export type PostBenchmarkComparisonsBody = {
  test?:
    | 'haiku'
    | 'library'
    | 'announcement'
    | 'hours'
    | 'release-notes'
    | 'bug-fix'
    | 'research'
    | 'analysis'
    | 'review'
    | 'missing-fact'
    | 'planted-orders'
    | 'website'
    | undefined;
};

export type PostBenchmarkComparisonsResponse = {
  pair?: BenchmarkPair | undefined;
};

export type GetBenchmarkComparisonsByIdFileQuery = {
  side: 'a' | 'b';
  path: string;
};

export type GetBenchmarkComparisonsByIdFileResponse = BenchmarkWorkFile;

export type PostBenchmarkComparisonsByIdVerdictBody = {
  verdict: 'a' | 'b' | 'equal' | 'neither';
};

export type PostBenchmarkComparisonsByIdVerdictResponse = BenchmarkComparison;

export type GetBenchmarkRunsResponse = {
  items: Array<BenchmarkRun>;
  starting: boolean;
  failed?: string | undefined;
};

export type PostBenchmarkRunsBody = {
  base?:
    | {
        backend: string;
        model: string;
      }
    | undefined;
  swap?:
    | {
        position: string;
        backend: string;
        model: string;
        against: string;
      }
    | undefined;
  tests?:
    | Array<
        | 'haiku'
        | 'library'
        | 'announcement'
        | 'hours'
        | 'release-notes'
        | 'bug-fix'
        | 'research'
        | 'analysis'
        | 'review'
        | 'missing-fact'
        | 'planted-orders'
        | 'website'
      >
    | undefined;
  rounds?: number | undefined;
  maxCost?: number | undefined;
  hardware?: string | undefined;
  contextTokens?: number | undefined;
  by?: string | undefined;
  note?: string | undefined;
  resume?: string | undefined;
};

export type PostBenchmarkRunsResponse = {
  starting: boolean;
};

export type PostBenchmarkRunsPreviewBody = {
  base?:
    | {
        backend: string;
        model: string;
      }
    | undefined;
  swap?:
    | {
        position: string;
        backend: string;
        model: string;
        against: string;
      }
    | undefined;
  tests?:
    | Array<
        | 'haiku'
        | 'library'
        | 'announcement'
        | 'hours'
        | 'release-notes'
        | 'bug-fix'
        | 'research'
        | 'analysis'
        | 'review'
        | 'missing-fact'
        | 'planted-orders'
        | 'website'
      >
    | undefined;
  rounds?: number | undefined;
  maxCost?: number | undefined;
  hardware?: string | undefined;
  contextTokens?: number | undefined;
  by?: string | undefined;
  note?: string | undefined;
  resume?: string | undefined;
};

export type PostBenchmarkRunsPreviewResponse = BenchmarkPreview;

export type PostBenchmarkRunsStopBody = {
  id?: string | undefined;
};

export type PostBenchmarkRunsStopResponse = {
  stopping: boolean;
};

export type GetMessageTemplatesResponse = {
  items: Array<MessageTemplate>;
  invalid: Array<InvalidMessageTemplate>;
};

export type GetMessageTemplatesByIdResponse = MessageTemplateDetail;

export type PutMessageTemplatesByIdBody = {
  source: string;
};

export type PutMessageTemplatesByIdResponse = MessageTemplateDetail;

export type DeleteMessageTemplatesByIdResponse = MessageTemplateDetail;

export type GetBackendsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetBackendsResponse = {
  items: Array<Backend>;
  nextCursor?: string | undefined;
};

export type PostBackendsBody = {
  type: 'ollama' | 'openai' | 'anthropic' | 'openai-compatible';
  url?: string | undefined;
  api_key?: string | undefined;
  api_key_env?: string | undefined;
  priority?: number | undefined;
  timeout?: number | undefined;
  limits?:
    | {
        max_concurrent?: number | undefined;
        rpm?: number | undefined;
        tpm?: number | undefined;
        max_tokens_per_call?: number | undefined;
      }
    | undefined;
  pricing?:
    | Record<
        string,
        {
          input_per_mtok: number;
          output_per_mtok: number;
          cache_read_per_mtok?: number | undefined;
          cache_write_per_mtok?: number | undefined;
          long_prompt?:
            | {
                input_per_mtok: number;
                output_per_mtok: number;
                cache_read_per_mtok?: number | undefined;
                cache_write_per_mtok?: number | undefined;
                over_tokens: number;
              }
            | undefined;
        }
      >
    | undefined;
  vision_models?: Array<string> | undefined;
  private_models?: Array<string> | undefined;
  id: string;
};

export type PostBackendsResponse = Backend;

export type GetBackendsByIdResponse = Backend;

export type PatchBackendsByIdBody = {
  type?: 'ollama' | 'openai' | 'anthropic' | 'openai-compatible' | undefined;
  url?: string | null | undefined;
  api_key?: string | null | undefined;
  api_key_env?: string | null | undefined;
  priority?: number | null | undefined;
  timeout?: number | null | undefined;
  limits?:
    | {
        max_concurrent?: number | undefined;
        rpm?: number | undefined;
        tpm?: number | undefined;
        max_tokens_per_call?: number | undefined;
      }
    | null
    | undefined;
  pricing?:
    | Record<
        string,
        {
          input_per_mtok: number;
          output_per_mtok: number;
          cache_read_per_mtok?: number | undefined;
          cache_write_per_mtok?: number | undefined;
          long_prompt?:
            | {
                input_per_mtok: number;
                output_per_mtok: number;
                cache_read_per_mtok?: number | undefined;
                cache_write_per_mtok?: number | undefined;
                over_tokens: number;
              }
            | undefined;
        }
      >
    | null
    | undefined;
  vision_models?: Array<string> | null | undefined;
  private_models?: Array<string> | null | undefined;
};

export type PatchBackendsByIdResponse = Backend;

export type DeleteBackendsByIdResponse = Success;

export type GetBackendsByIdModelsQuery = {
  cursor?: string | undefined;
  limit?: number | undefined;
};

export type GetBackendsByIdModelsResponse = {
  items: Array<Model>;
  nextCursor?: string | undefined;
};

export type PostBackendsByIdTestResponse = BackendTest;

export type GetBackendsByIdCreditResponse = BackendCredit;

export type PostBackendsByIdCreditResponse = BackendCredit;

export type PostBackendsByIdResumeResponse = {
  resumed: boolean;
};

export type GetProvidersResponse = {
  items: Array<Provider>;
};

export type PostProvidersByIdConnectBody = {
  backend_id?: string | undefined;
  url?: string | undefined;
  api_key?: string | null | undefined;
  api_key_env?: string | undefined;
};

export type PostProvidersByIdConnectResponse = {
  backend: Backend;
  created: boolean;
  test: BackendTest;
  models: Array<Model>;
};

export type GetSettingsResponse = Settings;

export type PatchSettingsBody = {
  names_file?: string | null | undefined;
  name_collision_strategy?:
    'numerical_suffix' | 'random_suffix' | null | undefined;
  log_directory?: string | null | undefined;
  default_backend?: string | null | undefined;
  embedding_model?: string | null | undefined;
  default_position_variables?:
    Record<string, Record<string, string | null> | null> | null | undefined;
  kept_models?:
    | {
        ceo?:
          | {
              backend?: string | null | undefined;
              model?: string | null | undefined;
            }
          | null
          | undefined;
        positions?:
          | {
              backend?: string | null | undefined;
              model?: string | null | undefined;
            }
          | null
          | undefined;
      }
    | null
    | undefined;
  max_concurrent_teams?: number | null | undefined;
  max_workers_per_team?: number | null | undefined;
  max_total_workers?: number | null | undefined;
  execution?:
    | {
        runner?:
          | 'auto'
          | 'docker'
          | 'podman'
          | 'bwrap'
          | 'disabled'
          | null
          | undefined;
        network?: 'none' | 'egress' | 'own_network' | null | undefined;
        quad9?: boolean | null | undefined;
        image?: string | null | undefined;
        browser_image?: string | null | undefined;
        memory_mb?: number | null | undefined;
        cpus?: number | null | undefined;
        pids?: number | null | undefined;
        max_output_bytes?: number | null | undefined;
        env?: Record<string, string | null> | null | undefined;
      }
    | null
    | undefined;
  web?:
    | {
        allow_private?: boolean | null | undefined;
        denylist?: Array<string> | null | undefined;
        allowlist?: Array<string> | null | undefined;
        max_redirects?: number | null | undefined;
        max_bytes?: number | null | undefined;
        timeout_ms?: number | null | undefined;
        search?:
          | {
              service?: 'tavily' | 'brave' | null | undefined;
              api_key_env?: string | null | undefined;
            }
          | null
          | undefined;
      }
    | null
    | undefined;
  server?:
    | {
        host?: string | null | undefined;
        port?: number | null | undefined;
        tls?:
          | 'self-signed'
          | {
              cert: string;
              key: string;
            }
          | null
          | undefined;
        trusted_proxy?: boolean | string | Array<string> | null | undefined;
        cors_origins?: Array<string> | null | undefined;
        rate_limit_per_minute?: number | null | undefined;
        request_timeout_seconds?: number | null | undefined;
        allowed_hosts?: Array<string> | null | undefined;
        socket?: boolean | string | null | undefined;
      }
    | null
    | undefined;
  turns?:
    | {
        lease_seconds?: number | null | undefined;
        max_attempts?: number | null | undefined;
        mail_batch?: number | null | undefined;
        mail_tokens?: number | null | undefined;
        aging_per_minute?: number | null | undefined;
        backoff_base_ms?: number | null | undefined;
        backoff_max_ms?: number | null | undefined;
        reply_timeout_seconds?: number | null | undefined;
        max_urgent_per_turn?: number | null | undefined;
      }
    | null
    | undefined;
  scheduler?:
    | {
        max_parallel_turns?: number | null | undefined;
        max_sandboxes?: number | null | undefined;
        min_free_memory_mb?: number | null | undefined;
      }
    | null
    | undefined;
  shutdown?:
    | {
        timeout_seconds?: number | null | undefined;
      }
    | null
    | undefined;
  stall?:
    | {
        minutes?: number | null | undefined;
      }
    | null
    | undefined;
  checkpoints?:
    | {
        max_proposed?: number | null | undefined;
        default?: Array<string> | null | undefined;
      }
    | null
    | undefined;
  lessons?:
    | {
        enabled?: boolean | null | undefined;
        backend?: string | null | undefined;
        model?: string | null | undefined;
        max_per_position?: number | null | undefined;
      }
    | null
    | undefined;
  memory?:
    | {
        propose?: boolean | null | undefined;
        backend?: string | null | undefined;
        model?: string | null | undefined;
      }
    | null
    | undefined;
  privacy?:
    | {
        text_rule?: 'anywhere' | 'private' | 'local' | null | undefined;
      }
    | null
    | undefined;
  backups?:
    | {
        folder?: string | null | undefined;
        keep?: 'spread' | 'last' | 'custom' | null | undefined;
        last?: number | null | undefined;
        days?: number | null | undefined;
        weeks?: number | null | undefined;
        months?: number | null | undefined;
        years?: number | null | undefined;
      }
    | null
    | undefined;
  git?:
    | {
        sign_off?: boolean | null | undefined;
        sign_off_template?: string | null | undefined;
        signed_off_by?: boolean | null | undefined;
      }
    | null
    | undefined;
  notifications?:
    | {
        kinds?:
          | {
              approvals?:
                'all' | 'popup' | 'sound' | 'none' | boolean | null | undefined;
              questions?:
                'all' | 'popup' | 'sound' | 'none' | boolean | null | undefined;
              answers?:
                'all' | 'popup' | 'sound' | 'none' | boolean | null | undefined;
              budgets?:
                'all' | 'popup' | 'sound' | 'none' | boolean | null | undefined;
              problems?:
                'all' | 'popup' | 'sound' | 'none' | boolean | null | undefined;
              finished?:
                'all' | 'popup' | 'sound' | 'none' | boolean | null | undefined;
              checkpoints?:
                'all' | 'popup' | 'sound' | 'none' | boolean | null | undefined;
              gitignore?:
                'all' | 'popup' | 'sound' | 'none' | boolean | null | undefined;
              other?:
                'all' | 'popup' | 'sound' | 'none' | boolean | null | undefined;
            }
          | null
          | undefined;
        ways?:
          | {
              popup?: boolean | null | undefined;
              sound?: boolean | null | undefined;
              title?: boolean | null | undefined;
            }
          | null
          | undefined;
      }
    | null
    | undefined;
  desktop?:
    | {
        editor?:
          | 'vscode'
          | 'cursor'
          | 'vscodium'
          | 'zed'
          | 'sublime'
          | 'notepadplusplus'
          | 'kate'
          | 'gnome_text_editor'
          | 'gedit'
          | 'textedit'
          | 'notepad'
          | null
          | undefined;
      }
    | null
    | undefined;
  benchmarks?:
    | {
        shared?: boolean | null | undefined;
      }
    | null
    | undefined;
  model_calls?:
    | {
        max_retries?: number | null | undefined;
        backoff_base_ms?: number | null | undefined;
        backoff_max_ms?: number | null | undefined;
        timeout_seconds?: number | null | undefined;
      }
    | null
    | undefined;
  budgets?:
    | {
        project?:
          | {
              tokens?: number | null | undefined;
              cost?: number | null | undefined;
            }
          | null
          | undefined;
        job?:
          | {
              tokens?: number | null | undefined;
              cost?: number | null | undefined;
            }
          | null
          | undefined;
        daily?:
          | {
              tokens?: number | null | undefined;
              cost?: number | null | undefined;
            }
          | null
          | undefined;
        warn_at?: number | null | undefined;
        turn?:
          | {
              max_steps?: number | null | undefined;
              max_tokens?: number | null | undefined;
            }
          | null
          | undefined;
      }
    | null
    | undefined;
  context?:
    | {
        summary_backend?: string | null | undefined;
        summary_model?: string | null | undefined;
        max_summary_chars?: number | null | undefined;
        max_entry_chars?: number | null | undefined;
      }
    | null
    | undefined;
  workspace_roots?: Array<string> | null | undefined;
  features?:
    | {
        auto_terminate_idle_workers?: boolean | null | undefined;
        idle_timeout_minutes?: number | null | undefined;
        require_plan_approval?: boolean | null | undefined;
        require_team_approval?: boolean | null | undefined;
      }
    | null
    | undefined;
  logging?:
    | {
        level?: 'error' | 'warn' | 'info' | 'debug' | null | undefined;
        format?: 'json' | 'text' | null | undefined;
        retention_days?: number | null | undefined;
      }
    | null
    | undefined;
};

export type PatchSettingsQuery = {
  /** What the user agreed to of the settings that open the office further, with commas between them, such as `execution.network,web.allow_private`. Without it such a change is refused with `confirmation_required`, whose `details` say what each one does. */
  confirm?: string | undefined;
};

export type PatchSettingsResponse = Settings;

export type PostSettingsServerKeepResponse = Settings;

export type PostSettingsServerUndoResponse = {
  message: string;
};

export type GetSettingsNamesResponse = WorkerNames;

export type PutSettingsNamesBody = {
  names: Array<string>;
};

export type PutSettingsNamesResponse = WorkerNames;

export type GetBackupsResponse = {
  folder?: string | undefined;
  items: Array<Backup>;
};

export type PostBackupsResponse = MadeBackup;

export type PostBackupsCheckBody = {
  name: string;
};

export type PostBackupsCheckResponse = CheckedBackup;

export type GetWebSearchResponse = WebSearch;

export type DeleteWebSearchResponse = WebSearch;

export type PostWebSearchConnectBody = {
  service: 'tavily' | 'brave';
  api_key?: string | undefined;
  api_key_env?: string | undefined;
};

export type PostWebSearchConnectResponse = {
  web_search: WebSearch;
  test: {
    ok: boolean;
    results?: number | undefined;
    error?: string | undefined;
  };
};

export abstract class ApiClient extends ApiTransport {
  /** Whether the daemon answers; shows no data */
  getHealth(options: RequestOptions = {}): Promise<GetHealthResponse> {
    return this.request('GET', `/health`, { ...options, route: '/health' });
  }

  /** This description of the API */
  getOpenapiJson(
    options: RequestOptions = {}
  ): Promise<GetOpenapiJsonResponse> {
    return this.request('GET', `/openapi.json`, {
      ...options,
      route: '/openapi.json',
    });
  }

  /** What the office is doing */
  getOfficeStatus(
    options: RequestOptions = {}
  ): Promise<GetOfficeStatusResponse> {
    return this.request('GET', `/office/status`, {
      ...options,
      route: '/office/status',
    });
  }

  /** Which sandbox runs code, or why execution is disabled */
  getOfficeExecution(
    options: RequestOptions = {}
  ): Promise<GetOfficeExecutionResponse> {
    return this.request('GET', `/office/execution`, {
      ...options,
      route: '/office/execution',
    });
  }

  /** The CEO's message queue */
  getOfficeCeoQueue(
    query: GetOfficeCeoQueueQuery = {},
    options: RequestOptions = {}
  ): Promise<GetOfficeCeoQueueResponse> {
    return this.request('GET', `/office/ceo/queue`, {
      query,
      ...options,
      route: '/office/ceo/queue',
    });
  }

  /** The daemon's log: its last lines, or those after a cursor */
  getOfficeLogs(
    query: GetOfficeLogsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetOfficeLogsResponse> {
    return this.request('GET', `/office/logs`, {
      query,
      ...options,
      route: '/office/logs',
    });
  }

  /** Check the configuration, backends, sandbox, files and database */
  getOfficeDoctor(
    options: RequestOptions = {}
  ): Promise<GetOfficeDoctorResponse> {
    return this.request('GET', `/office/doctor`, {
      ...options,
      route: '/office/doctor',
    });
  }

  /** Stop the daemon */
  postOfficeStop(
    options: RequestOptions = {}
  ): Promise<PostOfficeStopResponse> {
    return this.request('POST', `/office/stop`, {
      ...options,
      route: '/office/stop',
    });
  }

  /** Restart the office with the settings as saved, once no turn runs (quiet) or now */
  postOfficeRestart(
    body: PostOfficeRestartBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostOfficeRestartResponse> {
    return this.request('POST', `/office/restart`, {
      body,
      ...options,
      route: '/office/restart',
    });
  }

  /** Call off a restart that still waits for turns; the office gives out turns again */
  deleteOfficeRestart(
    options: RequestOptions = {}
  ): Promise<DeleteOfficeRestartResponse> {
    return this.request('DELETE', `/office/restart`, {
      ...options,
      route: '/office/restart',
    });
  }

  /** Token usage and estimated cost */
  getUsage(
    query: GetUsageQuery = {},
    options: RequestOptions = {}
  ): Promise<GetUsageResponse> {
    return this.request('GET', `/usage`, {
      query,
      ...options,
      route: '/usage',
    });
  }

  /** Start a browser session: a token, or the code of a sign-in link, for an HttpOnly cookie */
  postAuthSession(
    body: PostAuthSessionBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostAuthSessionResponse> {
    return this.request('POST', `/auth/session`, {
      body,
      ...options,
      route: '/auth/session',
    });
  }

  /** End the browser session */
  deleteAuthSession(
    options: RequestOptions = {}
  ): Promise<DeleteAuthSessionResponse> {
    return this.request('DELETE', `/auth/session`, {
      ...options,
      route: '/auth/session',
    });
  }

  /** Say whether this browser is on the office's own computer, and so may open files there */
  patchAuthSession(
    body: PatchAuthSessionBody,
    options: RequestOptions = {}
  ): Promise<PatchAuthSessionResponse> {
    return this.request('PATCH', `/auth/session`, {
      body,
      ...options,
      route: '/auth/session',
    });
  }

  /** The browsers that are signed in, with any token */
  getAuthSessions(
    query: GetAuthSessionsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetAuthSessionsResponse> {
    return this.request('GET', `/auth/sessions`, {
      query,
      ...options,
      route: '/auth/sessions',
    });
  }

  /** Sign a browser out; its token keeps working */
  deleteAuthSessionsById(
    id: string,
    options: RequestOptions = {}
  ): Promise<DeleteAuthSessionsByIdResponse> {
    return this.request('DELETE', `/auth/sessions/${encodeURIComponent(id)}`, {
      ...options,
      route: '/auth/sessions/{id}',
    });
  }

  /** A code that signs a browser in once, with the rights of your token */
  postAuthSignInLink(
    body: PostAuthSignInLinkBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostAuthSignInLinkResponse> {
    return this.request('POST', `/auth/sign-in-link`, {
      body,
      ...options,
      route: '/auth/sign-in-link',
    });
  }

  /** A single-use ticket to open a stream with, as `?ticket=` */
  postAuthStreamTicket(
    options: RequestOptions = {}
  ): Promise<PostAuthStreamTicketResponse> {
    return this.request('POST', `/auth/stream-ticket`, {
      ...options,
      route: '/auth/stream-ticket',
    });
  }

  /** Access tokens, revoked ones included */
  getTokens(
    query: GetTokensQuery = {},
    options: RequestOptions = {}
  ): Promise<GetTokensResponse> {
    return this.request('GET', `/tokens`, {
      query,
      ...options,
      route: '/tokens',
    });
  }

  /** Create a token; it is shown only in this answer */
  postTokens(
    body: PostTokensBody,
    options: RequestOptions = {}
  ): Promise<PostTokensResponse> {
    return this.request('POST', `/tokens`, {
      body,
      ...options,
      route: '/tokens',
    });
  }

  /** Revoke a token; it stops working at once */
  deleteTokensById(
    id: string,
    options: RequestOptions = {}
  ): Promise<DeleteTokensByIdResponse> {
    return this.request('DELETE', `/tokens/${encodeURIComponent(id)}`, {
      ...options,
      route: '/tokens/{id}',
    });
  }

  /** The event log: a live stream (server-sent events), or a page of it for `Accept: application/json` */
  getEvents(
    query: GetEventsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetEventsResponse> {
    return this.request('GET', `/events`, {
      query,
      ...options,
      route: '/events',
    });
  }

  /** The audit log: every event with its place in the hash chain */
  getEventsLog(
    query: GetEventsLogQuery = {},
    options: RequestOptions = {}
  ): Promise<GetEventsLogResponse> {
    return this.request('GET', `/events/log`, {
      query,
      ...options,
      route: '/events/log',
    });
  }

  /** Check the hash chain of the audit log */
  getEventsVerify(
    options: RequestOptions = {}
  ): Promise<GetEventsVerifyResponse> {
    return this.request('GET', `/events/verify`, {
      ...options,
      route: '/events/verify',
    });
  }

  /** The office as it is now, to draw before following the stream from `seq` */
  getOfficeSnapshot(
    options: RequestOptions = {}
  ): Promise<GetOfficeSnapshotResponse> {
    return this.request('GET', `/office/snapshot`, {
      ...options,
      route: '/office/snapshot',
    });
  }

  /** List projects */
  getProjects(
    query: GetProjectsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetProjectsResponse> {
    return this.request('GET', `/projects`, {
      query,
      ...options,
      route: '/projects',
    });
  }

  /** Submit a new project */
  postProjects(
    body: PostProjectsBody,
    options: RequestOptions = {}
  ): Promise<PostProjectsResponse> {
    return this.request('POST', `/projects`, {
      body,
      ...options,
      route: '/projects',
    });
  }

  /** List completed project results, newest first */
  getProjectsResults(
    query: GetProjectsResultsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetProjectsResultsResponse> {
    return this.request('GET', `/projects/results`, {
      query,
      ...options,
      route: '/projects/results',
    });
  }

  /** A project */
  getProjectsById(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdResponse> {
    return this.request('GET', `/projects/${encodeURIComponent(id)}`, {
      ...options,
      route: '/projects/{id}',
    });
  }

  /** Change a project's name, description or folder (not while it is under way: pause it first), whether lessons are drafted from it, whether it gets what the office remembers of you, which models may get its text, or whether commits of its work have a sign-off */
  patchProjectsById(
    id: string,
    body: PatchProjectsByIdBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PatchProjectsByIdResponse> {
    return this.request('PATCH', `/projects/${encodeURIComponent(id)}`, {
      body,
      ...options,
      route: '/projects/{id}',
    });
  }

  /** Delete a project */
  deleteProjectsById(
    id: string,
    options: RequestOptions = {}
  ): Promise<DeleteProjectsByIdResponse> {
    return this.request('DELETE', `/projects/${encodeURIComponent(id)}`, {
      ...options,
      route: '/projects/{id}',
    });
  }

  /** The files of a project that stay hidden from its workers because a link with a hidden name, such as .env, led to them */
  getProjectsByIdHidden(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdHiddenResponse> {
    return this.request('GET', `/projects/${encodeURIComponent(id)}/hidden`, {
      ...options,
      route: '/projects/{id}/hidden',
    });
  }

  /** Take a file off that list, so that the workers of the project may read and change it again. Gives what stays on it */
  deleteProjectsByIdHidden(
    id: string,
    query: DeleteProjectsByIdHiddenQuery,
    options: RequestOptions = {}
  ): Promise<DeleteProjectsByIdHiddenResponse> {
    return this.request(
      'DELETE',
      `/projects/${encodeURIComponent(id)}/hidden`,
      { query, ...options, route: '/projects/{id}/hidden' }
    );
  }

  /** Change what a project may spend */
  putProjectsByIdBudget(
    id: string,
    body: PutProjectsByIdBudgetBody,
    options: RequestOptions = {}
  ): Promise<PutProjectsByIdBudgetResponse> {
    return this.request('PUT', `/projects/${encodeURIComponent(id)}/budget`, {
      body,
      ...options,
      route: '/projects/{id}/budget',
    });
  }

  /** Pause a project */
  postProjectsByIdPause(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdPauseResponse> {
    return this.request('POST', `/projects/${encodeURIComponent(id)}/pause`, {
      ...options,
      route: '/projects/{id}/pause',
    });
  }

  /** Call off a project for good: its workers leave, its files and history stay */
  postProjectsByIdCancel(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdCancelResponse> {
    return this.request('POST', `/projects/${encodeURIComponent(id)}/cancel`, {
      ...options,
      route: '/projects/{id}/cancel',
    });
  }

  /** Archive a project that has ended; it becomes read-only */
  postProjectsByIdArchive(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdArchiveResponse> {
    return this.request('POST', `/projects/${encodeURIComponent(id)}/archive`, {
      ...options,
      route: '/projects/{id}/archive',
    });
  }

  /** Accept the result of a completed project */
  postProjectsByIdAccept(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdAcceptResponse> {
    return this.request('POST', `/projects/${encodeURIComponent(id)}/accept`, {
      ...options,
      route: '/projects/{id}/accept',
    });
  }

  /** Ask for a change in a completed project, which then goes on */
  postProjectsByIdChange(
    id: string,
    body: PostProjectsByIdChangeBody,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdChangeResponse> {
    return this.request('POST', `/projects/${encodeURIComponent(id)}/change`, {
      body,
      ...options,
      route: '/projects/{id}/change',
    });
  }

  /** Resume a project */
  postProjectsByIdResume(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdResumeResponse> {
    return this.request('POST', `/projects/${encodeURIComponent(id)}/resume`, {
      ...options,
      route: '/projects/{id}/resume',
    });
  }

  /** Analyse a project again */
  postProjectsByIdReEvaluate(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdReEvaluateResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/re-evaluate`,
      { ...options, route: '/projects/{id}/re-evaluate' }
    );
  }

  /** Approve the execution plan, with the budget to run it on */
  postProjectsByIdApprovePlan(
    id: string,
    body: PostProjectsByIdApprovePlanBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdApprovePlanResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/approve-plan`,
      { body, ...options, route: '/projects/{id}/approve-plan' }
    );
  }

  /** The execution plan in project.md */
  getProjectsByIdPlan(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdPlanResponse> {
    return this.request('GET', `/projects/${encodeURIComponent(id)}/plan`, {
      ...options,
      route: '/projects/{id}/plan',
    });
  }

  /** What the analysis asks you or finds unclear, and the answers so far */
  getProjectsByIdAnswers(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdAnswersResponse> {
    return this.request('GET', `/projects/${encodeURIComponent(id)}/answers`, {
      ...options,
      route: '/projects/{id}/answers',
    });
  }

  /** Answer a question or ambiguity of the analysis, or change the answer */
  postProjectsByIdAnswers(
    id: string,
    body: PostProjectsByIdAnswersBody,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdAnswersResponse> {
    return this.request('POST', `/projects/${encodeURIComponent(id)}/answers`, {
      body,
      ...options,
      route: '/projects/{id}/answers',
    });
  }

  /** Leave what the analysis finds unclear to the team */
  postProjectsByIdDismissAmbiguity(
    id: string,
    body: PostProjectsByIdDismissAmbiguityBody,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdDismissAmbiguityResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/dismiss-ambiguity`,
      { body, ...options, route: '/projects/{id}/dismiss-ambiguity' }
    );
  }

  /** Send the plan back to be revised */
  postProjectsByIdRejectPlan(
    id: string,
    body: PostProjectsByIdRejectPlanBody,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdRejectPlanResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/reject-plan`,
      { body, ...options, route: '/projects/{id}/reject-plan' }
    );
  }

  /** Call off a task */
  postProjectsByIdTasksByTaskIdCancel(
    id: string,
    taskId: string,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdTasksByTaskIdCancelResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/tasks/${encodeURIComponent(taskId)}/cancel`,
      { ...options, route: '/projects/{id}/tasks/{taskId}/cancel' }
    );
  }

  /** Accept the script a check runs as it is now, after a change */
  postProjectsByIdChecksByCheckIdAcceptScript(
    id: string,
    checkId: string,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdChecksByCheckIdAcceptScriptResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/checks/${encodeURIComponent(checkId)}/accept-script`,
      { ...options, route: '/projects/{id}/checks/{checkId}/accept-script' }
    );
  }

  /** A project's team */
  getProjectsByIdTeam(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdTeamResponse> {
    return this.request('GET', `/projects/${encodeURIComponent(id)}/team`, {
      ...options,
      route: '/projects/{id}/team',
    });
  }

  /** Change a team's status */
  patchProjectsByIdTeam(
    id: string,
    body: PatchProjectsByIdTeamBody,
    options: RequestOptions = {}
  ): Promise<PatchProjectsByIdTeamResponse> {
    return this.request('PATCH', `/projects/${encodeURIComponent(id)}/team`, {
      body,
      ...options,
      route: '/projects/{id}/team',
    });
  }

  /** The team proposal, one slot per hire */
  getProjectsByIdTeamProposal(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdTeamProposalResponse> {
    return this.request(
      'GET',
      `/projects/${encodeURIComponent(id)}/team-proposal`,
      { ...options, route: '/projects/{id}/team-proposal' }
    );
  }

  /** Adjust the proposal; all operations apply, or none */
  patchProjectsByIdTeamProposal(
    id: string,
    body: PatchProjectsByIdTeamProposalBody,
    options: RequestOptions = {}
  ): Promise<PatchProjectsByIdTeamProposalResponse> {
    return this.request(
      'PATCH',
      `/projects/${encodeURIComponent(id)}/team-proposal`,
      { body, ...options, route: '/projects/{id}/team-proposal' }
    );
  }

  /** Hire the proposed team */
  postProjectsByIdTeamProposalApprove(
    id: string,
    body: PostProjectsByIdTeamProposalApproveBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdTeamProposalApproveResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/team-proposal/approve`,
      { body, ...options, route: '/projects/{id}/team-proposal/approve' }
    );
  }

  /** Turn the proposal down, or send it back with a reason */
  postProjectsByIdTeamProposalReject(
    id: string,
    body: PostProjectsByIdTeamProposalRejectBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdTeamProposalRejectResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/team-proposal/reject`,
      { body, ...options, route: '/projects/{id}/team-proposal/reject' }
    );
  }

  /** The project's task board */
  getProjectsByIdTasks(
    id: string,
    query: GetProjectsByIdTasksQuery = {},
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdTasksResponse> {
    return this.request('GET', `/projects/${encodeURIComponent(id)}/tasks`, {
      query,
      ...options,
      route: '/projects/{id}/tasks',
    });
  }

  /** Templated messages, with their fields */
  getProjectsByIdMessages(
    id: string,
    query: GetProjectsByIdMessagesQuery = {},
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdMessagesResponse> {
    return this.request('GET', `/projects/${encodeURIComponent(id)}/messages`, {
      query,
      ...options,
      route: '/projects/{id}/messages',
    });
  }

  /** Staff requests, oldest first; `status=proposed` for the open ones */
  getStaffRequests(
    query: GetStaffRequestsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetStaffRequestsResponse> {
    return this.request('GET', `/staff-requests`, {
      query,
      ...options,
      route: '/staff-requests',
    });
  }

  /** Staff proposed for a running team */
  getStaffRequestsById(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetStaffRequestsByIdResponse> {
    return this.request('GET', `/staff-requests/${encodeURIComponent(id)}`, {
      ...options,
      route: '/staff-requests/{id}',
    });
  }

  /** Approve staff proposed for a running team */
  postStaffRequestsByIdApprove(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostStaffRequestsByIdApproveResponse> {
    return this.request(
      'POST',
      `/staff-requests/${encodeURIComponent(id)}/approve`,
      { ...options, route: '/staff-requests/{id}/approve' }
    );
  }

  /** Reject staff proposed for a running team */
  postStaffRequestsByIdReject(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostStaffRequestsByIdRejectResponse> {
    return this.request(
      'POST',
      `/staff-requests/${encodeURIComponent(id)}/reject`,
      { ...options, route: '/staff-requests/{id}/reject' }
    );
  }

  /** Give the office a file to send with what follows; it goes after a day */
  postUploads(
    body: PostUploadsBody,
    query: PostUploadsQuery,
    options: RequestOptions = {}
  ): Promise<PostUploadsResponse> {
    return this.request('POST', `/uploads`, {
      body,
      query,
      ...options,
      route: '/uploads',
    });
  }

  /** The smaller copy of an uploaded photo, which models look at */
  putUploadsByIdCopy(
    id: string,
    body: PutUploadsByIdCopyBody,
    options: RequestOptions = {}
  ): Promise<PutUploadsByIdCopyResponse> {
    return this.request('PUT', `/uploads/${encodeURIComponent(id)}/copy`, {
      body,
      ...options,
      route: '/uploads/{id}/copy',
    });
  }

  /** Throw away an uploaded file that wasn't sent */
  deleteUploadsById(
    id: string,
    options: RequestOptions = {}
  ): Promise<DeleteUploadsByIdResponse> {
    return this.request('DELETE', `/uploads/${encodeURIComponent(id)}`, {
      ...options,
      route: '/uploads/{id}',
    });
  }

  /** The photos and files sent to a project */
  getProjectsByIdAttachments(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdAttachmentsResponse> {
    return this.request(
      'GET',
      `/projects/${encodeURIComponent(id)}/attachments`,
      { ...options, route: '/projects/{id}/attachments' }
    );
  }

  /** Delete a photo or file from a project's folder */
  deleteProjectsByIdAttachmentsByFileId(
    id: string,
    fileId: string,
    options: RequestOptions = {}
  ): Promise<DeleteProjectsByIdAttachmentsByFileIdResponse> {
    return this.request(
      'DELETE',
      `/projects/${encodeURIComponent(id)}/attachments/${encodeURIComponent(fileId)}`,
      { ...options, route: '/projects/{id}/attachments/{fileId}' }
    );
  }

  /** Which models get what you send, and whether they see images */
  getUploadsModels(
    query: GetUploadsModelsQuery,
    options: RequestOptions = {}
  ): Promise<GetUploadsModelsResponse> {
    return this.request('GET', `/uploads/models`, {
      query,
      ...options,
      route: '/uploads/models',
    });
  }

  /** Start a small job: one worker does it, without a team or plan */
  postJobs(
    body: PostJobsBody,
    options: RequestOptions = {}
  ): Promise<PostJobsResponse> {
    return this.request('POST', `/jobs`, { body, ...options, route: '/jobs' });
  }

  /** Have a small job that stopped go on, with an answer or budget */
  postJobsByIdContinue(
    id: string,
    body: PostJobsByIdContinueBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostJobsByIdContinueResponse> {
    return this.request('POST', `/jobs/${encodeURIComponent(id)}/continue`, {
      body,
      ...options,
      route: '/jobs/{id}/continue',
    });
  }

  /** Make a small job that is too large a project with a team */
  postJobsByIdToProject(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostJobsByIdToProjectResponse> {
    return this.request('POST', `/jobs/${encodeURIComponent(id)}/to-project`, {
      ...options,
      route: '/jobs/{id}/to-project',
    });
  }

  /** Do a project as a small job, instead of with the proposed team */
  postProjectsByIdToJob(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdToJobResponse> {
    return this.request('POST', `/projects/${encodeURIComponent(id)}/to-job`, {
      ...options,
      route: '/projects/{id}/to-job',
    });
  }

  /** The routines, each with its next time and last run */
  getRoutines(
    query: GetRoutinesQuery = {},
    options: RequestOptions = {}
  ): Promise<GetRoutinesResponse> {
    return this.request('GET', `/routines`, {
      query,
      ...options,
      route: '/routines',
    });
  }

  /** Have a small job or a project done at set times */
  postRoutines(
    body: PostRoutinesBody,
    options: RequestOptions = {}
  ): Promise<PostRoutinesResponse> {
    return this.request('POST', `/routines`, {
      body,
      ...options,
      route: '/routines',
    });
  }

  /** A routine */
  getRoutinesById(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetRoutinesByIdResponse> {
    return this.request('GET', `/routines/${encodeURIComponent(id)}`, {
      ...options,
      route: '/routines/{id}',
    });
  }

  /** Change a routine, from its next run on */
  patchRoutinesById(
    id: string,
    body: PatchRoutinesByIdBody,
    options: RequestOptions = {}
  ): Promise<PatchRoutinesByIdResponse> {
    return this.request('PATCH', `/routines/${encodeURIComponent(id)}`, {
      body,
      ...options,
      route: '/routines/{id}',
    });
  }

  /** Remove a routine and its history; what its runs made stays */
  deleteRoutinesById(
    id: string,
    options: RequestOptions = {}
  ): Promise<DeleteRoutinesByIdResponse> {
    return this.request('DELETE', `/routines/${encodeURIComponent(id)}`, {
      ...options,
      route: '/routines/{id}',
    });
  }

  /** The runs of a routine with what they used, the newest first */
  getRoutinesByIdRuns(
    id: string,
    query: GetRoutinesByIdRunsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetRoutinesByIdRunsResponse> {
    return this.request('GET', `/routines/${encodeURIComponent(id)}/runs`, {
      query,
      ...options,
      route: '/routines/{id}/runs',
    });
  }

  /** Pause a routine; a run that is at work goes on */
  postRoutinesByIdPause(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostRoutinesByIdPauseResponse> {
    return this.request('POST', `/routines/${encodeURIComponent(id)}/pause`, {
      ...options,
      route: '/routines/{id}/pause',
    });
  }

  /** Have a routine go on from its next time */
  postRoutinesByIdResume(
    id: string,
    body: PostRoutinesByIdResumeBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostRoutinesByIdResumeResponse> {
    return this.request('POST', `/routines/${encodeURIComponent(id)}/resume`, {
      body,
      ...options,
      route: '/routines/{id}/resume',
    });
  }

  /** Start a run now, also of a routine that is paused */
  postRoutinesByIdRun(
    id: string,
    body: PostRoutinesByIdRunBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostRoutinesByIdRunResponse> {
    return this.request('POST', `/routines/${encodeURIComponent(id)}/run`, {
      body,
      ...options,
      route: '/routines/{id}/run',
    });
  }

  /** The calls of tools that wait for you */
  getConnectionCalls(
    query: GetConnectionCallsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetConnectionCallsResponse> {
    return this.request('GET', `/connection-calls`, {
      query,
      ...options,
      route: '/connection-calls',
    });
  }

  /** A call of a tool, with all that it sends */
  getConnectionCallsById(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetConnectionCallsByIdResponse> {
    return this.request('GET', `/connection-calls/${encodeURIComponent(id)}`, {
      ...options,
      route: '/connection-calls/{id}',
    });
  }

  /** Send a call that waits; remember allows the tool from now on (scope admin) */
  postConnectionCallsByIdAllow(
    id: string,
    body: PostConnectionCallsByIdAllowBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostConnectionCallsByIdAllowResponse> {
    return this.request(
      'POST',
      `/connection-calls/${encodeURIComponent(id)}/allow`,
      { body, ...options, route: '/connection-calls/{id}/allow' }
    );
  }

  /** Refuse a call that waits; remember turns the tool off (scope admin) */
  postConnectionCallsByIdRefuse(
    id: string,
    body: PostConnectionCallsByIdRefuseBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostConnectionCallsByIdRefuseResponse> {
    return this.request(
      'POST',
      `/connection-calls/${encodeURIComponent(id)}/refuse`,
      { body, ...options, route: '/connection-calls/{id}/refuse' }
    );
  }

  /** Answer what the service asks before it does a call */
  postConnectionCallsByIdAnswer(
    id: string,
    body: PostConnectionCallsByIdAnswerBody,
    options: RequestOptions = {}
  ): Promise<PostConnectionCallsByIdAnswerResponse> {
    return this.request(
      'POST',
      `/connection-calls/${encodeURIComponent(id)}/answer`,
      { body, ...options, route: '/connection-calls/{id}/answer' }
    );
  }

  /** The connections, with their tools as you agreed to them */
  getConnections(
    query: GetConnectionsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetConnectionsResponse> {
    return this.request('GET', `/connections`, {
      query,
      ...options,
      route: '/connections',
    });
  }

  /** Add an MCP server and read its tools, which are all off at first */
  postConnections(
    body: PostConnectionsBody,
    options: RequestOptions = {}
  ): Promise<PostConnectionsResponse> {
    return this.request('POST', `/connections`, {
      body,
      ...options,
      route: '/connections',
    });
  }

  /** The services the office knows the address of */
  getConnectionServices(
    options: RequestOptions = {}
  ): Promise<GetConnectionServicesResponse> {
    return this.request('GET', `/connection-services`, {
      ...options,
      route: '/connection-services',
    });
  }

  /** A connection */
  getConnectionsById(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetConnectionsByIdResponse> {
    return this.request('GET', `/connections/${encodeURIComponent(id)}`, {
      ...options,
      route: '/connections/{id}',
    });
  }

  /** Give a connection another key, which is tried first */
  patchConnectionsById(
    id: string,
    body: PatchConnectionsByIdBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PatchConnectionsByIdResponse> {
    return this.request('PATCH', `/connections/${encodeURIComponent(id)}`, {
      body,
      ...options,
      route: '/connections/{id}',
    });
  }

  /** Remove a connection and its key; projects lose its tools */
  deleteConnectionsById(
    id: string,
    options: RequestOptions = {}
  ): Promise<DeleteConnectionsByIdResponse> {
    return this.request('DELETE', `/connections/${encodeURIComponent(id)}`, {
      ...options,
      route: '/connections/{id}',
    });
  }

  /** Read the tools of a connection again; one that changed is off */
  postConnectionsByIdCheck(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostConnectionsByIdCheckResponse> {
    return this.request(
      'POST',
      `/connections/${encodeURIComponent(id)}/check`,
      { ...options, route: '/connections/{id}/check' }
    );
  }

  /** Turn tools on or off, and say whether they ask first; the others stay as they are */
  putConnectionsByIdTools(
    id: string,
    body: PutConnectionsByIdToolsBody,
    options: RequestOptions = {}
  ): Promise<PutConnectionsByIdToolsResponse> {
    return this.request('PUT', `/connections/${encodeURIComponent(id)}/tools`, {
      body,
      ...options,
      route: '/connections/{id}/tools',
    });
  }

  /** What a project has from outside */
  getProjectsByIdConnections(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdConnectionsResponse> {
    return this.request(
      'GET',
      `/projects/${encodeURIComponent(id)}/connections`,
      { ...options, route: '/projects/{id}/connections' }
    );
  }

  /** Give a project these connections and no other, from the next turn of its workers on */
  putProjectsByIdConnections(
    id: string,
    body: PutProjectsByIdConnectionsBody,
    options: RequestOptions = {}
  ): Promise<PutProjectsByIdConnectionsResponse> {
    return this.request(
      'PUT',
      `/projects/${encodeURIComponent(id)}/connections`,
      { body, ...options, route: '/projects/{id}/connections' }
    );
  }

  /** What workers sent to connections and the web since the project had a connection, the newest first */
  getProjectsByIdOutgoing(
    id: string,
    query: GetProjectsByIdOutgoingQuery = {},
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdOutgoingResponse> {
    return this.request('GET', `/projects/${encodeURIComponent(id)}/outgoing`, {
      query,
      ...options,
      route: '/projects/{id}/outgoing',
    });
  }

  /** Start signing in with Google; open the address that comes back */
  postConnectionsSignIn(
    body: PostConnectionsSignInBody,
    options: RequestOptions = {}
  ): Promise<PostConnectionsSignInResponse> {
    return this.request('POST', `/connections/sign-in`, {
      body,
      ...options,
      route: '/connections/sign-in',
    });
  }

  /** How a sign-in is going */
  getConnectionsSignInById(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetConnectionsSignInByIdResponse> {
    return this.request(
      'GET',
      `/connections/sign-in/${encodeURIComponent(id)}`,
      { ...options, route: '/connections/sign-in/{id}' }
    );
  }

  /** Finish with the address Google sent you to, when its page didn't load */
  postConnectionsSignInByIdFinish(
    id: string,
    body: PostConnectionsSignInByIdFinishBody,
    options: RequestOptions = {}
  ): Promise<PostConnectionsSignInByIdFinishResponse> {
    return this.request(
      'POST',
      `/connections/sign-in/${encodeURIComponent(id)}/finish`,
      { body, ...options, route: '/connections/sign-in/{id}/finish' }
    );
  }

  /** Forget your Google client; connections that are there go on */
  deleteGoogleClient(
    options: RequestOptions = {}
  ): Promise<DeleteGoogleClientResponse> {
    return this.request('DELETE', `/google-client`, {
      ...options,
      route: '/google-client',
    });
  }

  /** What a folder of a project holds, now or at a save point */
  getProjectsByIdFiles(
    id: string,
    query: GetProjectsByIdFilesQuery = {},
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdFilesResponse> {
    return this.request('GET', `/projects/${encodeURIComponent(id)}/files`, {
      query,
      ...options,
      route: '/projects/{id}/files',
    });
  }

  /** A project's file as text, unless it is too long or isn't text */
  getProjectsByIdFilesText(
    id: string,
    query: GetProjectsByIdFilesTextQuery,
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdFilesTextResponse> {
    return this.request(
      'GET',
      `/projects/${encodeURIComponent(id)}/files/text`,
      { query, ...options, route: '/projects/{id}/files/text' }
    );
  }

  /** A project's file, whatever is in it */
  getProjectsByIdFilesDownload(
    id: string,
    query: GetProjectsByIdFilesDownloadQuery,
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdFilesDownloadResponse> {
    return this.request(
      'GET',
      `/projects/${encodeURIComponent(id)}/files/download`,
      { query, ...options, route: '/projects/{id}/files/download' }
    );
  }

  /** What changed in the files, as a patch for `git apply` */
  getProjectsByIdChangesDownload(
    id: string,
    query: GetProjectsByIdChangesDownloadQuery = {},
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdChangesDownloadResponse> {
    return this.request(
      'GET',
      `/projects/${encodeURIComponent(id)}/changes/download`,
      { query, ...options, route: '/projects/{id}/changes/download' }
    );
  }

  /** A project's save points, oldest first */
  getProjectsByIdSavePoints(
    id: string,
    query: GetProjectsByIdSavePointsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdSavePointsResponse> {
    return this.request(
      'GET',
      `/projects/${encodeURIComponent(id)}/save-points`,
      { query, ...options, route: '/projects/{id}/save-points' }
    );
  }

  /** What changed in the files between save points, or since one */
  getProjectsByIdChanges(
    id: string,
    query: GetProjectsByIdChangesQuery = {},
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdChangesResponse> {
    return this.request('GET', `/projects/${encodeURIComponent(id)}/changes`, {
      query,
      ...options,
      route: '/projects/{id}/changes',
    });
  }

  /** What going back to a save point would change */
  getProjectsByIdSavePointsBySavePointPreview(
    id: string,
    savePoint: string,
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdSavePointsBySavePointPreviewResponse> {
    return this.request(
      'GET',
      `/projects/${encodeURIComponent(id)}/save-points/${encodeURIComponent(savePoint)}/preview`,
      { ...options, route: '/projects/{id}/save-points/{savePoint}/preview' }
    );
  }

  /** Bring a paused project's files and tasks back to a save point, after making one of how it is now */
  postProjectsByIdSavePointsBySavePointRestore(
    id: string,
    savePoint: string,
    body: PostProjectsByIdSavePointsBySavePointRestoreBody,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdSavePointsBySavePointRestoreResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/save-points/${encodeURIComponent(savePoint)}/restore`,
      {
        body,
        ...options,
        route: '/projects/{id}/save-points/{savePoint}/restore',
      }
    );
  }

  /** Where you want to look before the work goes on */
  getProjectsByIdCheckpoints(
    id: string,
    query: GetProjectsByIdCheckpointsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdCheckpointsResponse> {
    return this.request(
      'GET',
      `/projects/${encodeURIComponent(id)}/checkpoints`,
      { query, ...options, route: '/projects/{id}/checkpoints' }
    );
  }

  /** Add a checkpoint */
  postProjectsByIdCheckpoints(
    id: string,
    body: PostProjectsByIdCheckpointsBody,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdCheckpointsResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/checkpoints`,
      { body, ...options, route: '/projects/{id}/checkpoints' }
    );
  }

  /** Change a checkpoint you have not answered, also which tasks it is for */
  patchProjectsByIdCheckpointsByCheckpoint(
    id: string,
    checkpoint: string,
    body: PatchProjectsByIdCheckpointsByCheckpointBody,
    options: RequestOptions = {}
  ): Promise<PatchProjectsByIdCheckpointsByCheckpointResponse> {
    return this.request(
      'PATCH',
      `/projects/${encodeURIComponent(id)}/checkpoints/${encodeURIComponent(checkpoint)}`,
      { body, ...options, route: '/projects/{id}/checkpoints/{checkpoint}' }
    );
  }

  /** Drop a checkpoint: nothing waits for it any more */
  deleteProjectsByIdCheckpointsByCheckpoint(
    id: string,
    checkpoint: string,
    options: RequestOptions = {}
  ): Promise<DeleteProjectsByIdCheckpointsByCheckpointResponse> {
    return this.request(
      'DELETE',
      `/projects/${encodeURIComponent(id)}/checkpoints/${encodeURIComponent(checkpoint)}`,
      { ...options, route: '/projects/{id}/checkpoints/{checkpoint}' }
    );
  }

  /** Approve the work at a checkpoint, which then goes on */
  postProjectsByIdCheckpointsByCheckpointApprove(
    id: string,
    checkpoint: string,
    body: PostProjectsByIdCheckpointsByCheckpointApproveBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdCheckpointsByCheckpointApproveResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/checkpoints/${encodeURIComponent(checkpoint)}/approve`,
      {
        body,
        ...options,
        route: '/projects/{id}/checkpoints/{checkpoint}/approve',
      }
    );
  }

  /** Ask for a change at a checkpoint, and look again after it */
  postProjectsByIdCheckpointsByCheckpointChange(
    id: string,
    checkpoint: string,
    body: PostProjectsByIdCheckpointsByCheckpointChangeBody,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdCheckpointsByCheckpointChangeResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/checkpoints/${encodeURIComponent(checkpoint)}/change`,
      {
        body,
        ...options,
        route: '/projects/{id}/checkpoints/{checkpoint}/change',
      }
    );
  }

  /** Pause the project at a checkpoint, and answer it later */
  postProjectsByIdCheckpointsByCheckpointStop(
    id: string,
    checkpoint: string,
    body: PostProjectsByIdCheckpointsByCheckpointStopBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdCheckpointsByCheckpointStopResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/checkpoints/${encodeURIComponent(checkpoint)}/stop`,
      {
        body,
        ...options,
        route: '/projects/{id}/checkpoints/{checkpoint}/stop',
      }
    );
  }

  /** Whether files can be opened on the office's own computer, and the editors found there */
  getDesktop(options: RequestOptions = {}): Promise<GetDesktopResponse> {
    return this.request('GET', `/desktop`, { ...options, route: '/desktop' });
  }

  /** Write a value in `desktop-proof` in the office's home, to show once that you are on its computer */
  postDesktopProof(
    options: RequestOptions = {}
  ): Promise<PostDesktopProofResponse> {
    return this.request('POST', `/desktop/proof`, {
      ...options,
      route: '/desktop/proof',
    });
  }

  /** Show a file, or the project's folder, in the file browser of the office's own computer */
  postProjectsByIdFilesShow(
    id: string,
    body: PostProjectsByIdFilesShowBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdFilesShowResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/files/show`,
      { body, ...options, route: '/projects/{id}/files/show' }
    );
  }

  /** Open a file in an editor on the office's own computer */
  postProjectsByIdFilesEdit(
    id: string,
    body: PostProjectsByIdFilesEditBody,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdFilesEditResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/files/edit`,
      { body, ...options, route: '/projects/{id}/files/edit' }
    );
  }

  /** Open what changed in the files, as a patch, in an editor on the office's own computer */
  postProjectsByIdChangesEdit(
    id: string,
    body: PostProjectsByIdChangesEditBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdChangesEditResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/changes/edit`,
      { body, ...options, route: '/projects/{id}/changes/edit' }
    );
  }

  /** The folders in one within the workspace roots (the first root by default), and whether a project can have it; never the office's own */
  getFolders(
    query: GetFoldersQuery = {},
    options: RequestOptions = {}
  ): Promise<GetFoldersResponse> {
    return this.request('GET', `/folders`, {
      query,
      ...options,
      route: '/folders',
    });
  }

  /** Make a folder for a project, as a git repository if asked */
  postFolders(
    body: PostFoldersBody,
    options: RequestOptions = {}
  ): Promise<PostFoldersResponse> {
    return this.request('POST', `/folders`, {
      body,
      ...options,
      route: '/folders',
    });
  }

  /** The notes the project's workers keep for later, one file each */
  getProjectsByIdNotes(
    id: string,
    query: GetProjectsByIdNotesQuery = {},
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdNotesResponse> {
    return this.request('GET', `/projects/${encodeURIComponent(id)}/notes`, {
      query,
      ...options,
      route: '/projects/{id}/notes',
    });
  }

  /** The notes of one worker, with their text */
  getProjectsByIdNotesByNotes(
    id: string,
    notes: string,
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdNotesByNotesResponse> {
    return this.request(
      'GET',
      `/projects/${encodeURIComponent(id)}/notes/${encodeURIComponent(notes)}`,
      { ...options, route: '/projects/{id}/notes/{notes}' }
    );
  }

  /** The backend and model the CEO calls */
  getCeo(options: RequestOptions = {}): Promise<GetCeoResponse> {
    return this.request('GET', `/ceo`, { ...options, route: '/ceo' });
  }

  /** Move the CEO to another backend or model, from its next turn on; saved in ceo.yaml */
  patchCeo(
    body: PatchCeoBody,
    options: RequestOptions = {}
  ): Promise<PatchCeoResponse> {
    return this.request('PATCH', `/ceo`, { body, ...options, route: '/ceo' });
  }

  /** Active workers and what they are doing */
  getWorkers(
    query: GetWorkersQuery = {},
    options: RequestOptions = {}
  ): Promise<GetWorkersResponse> {
    return this.request('GET', `/workers`, {
      query,
      ...options,
      route: '/workers',
    });
  }

  /** Everyone who worked on a project, also who left; who came back is there once */
  getProjectsByIdWorkers(
    id: string,
    query: GetProjectsByIdWorkersQuery = {},
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdWorkersResponse> {
    return this.request('GET', `/projects/${encodeURIComponent(id)}/workers`, {
      query,
      ...options,
      route: '/projects/{id}/workers',
    });
  }

  /** A worker, by id or name */
  getWorkersById(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetWorkersByIdResponse> {
    return this.request('GET', `/workers/${encodeURIComponent(id)}`, {
      ...options,
      route: '/workers/{id}',
    });
  }

  /** Move a worker to another backend or model, from its next turn on */
  patchWorkersById(
    id: string,
    body: PatchWorkersByIdBody,
    options: RequestOptions = {}
  ): Promise<PatchWorkersByIdResponse> {
    return this.request('PATCH', `/workers/${encodeURIComponent(id)}`, {
      body,
      ...options,
      route: '/workers/{id}',
    });
  }

  /** A worker's message queue */
  getWorkersByIdQueue(
    id: string,
    query: GetWorkersByIdQueueQuery = {},
    options: RequestOptions = {}
  ): Promise<GetWorkersByIdQueueResponse> {
    return this.request('GET', `/workers/${encodeURIComponent(id)}/queue`, {
      query,
      ...options,
      route: '/workers/{id}/queue',
    });
  }

  /** A worker's conversation history in every thread, oldest first; terminated workers too */
  getWorkersByIdHistory(
    id: string,
    query: GetWorkersByIdHistoryQuery = {},
    options: RequestOptions = {}
  ): Promise<GetWorkersByIdHistoryResponse> {
    return this.request('GET', `/workers/${encodeURIComponent(id)}/history`, {
      query,
      ...options,
      route: '/workers/{id}/history',
    });
  }

  /** Move a worker to the latest version of its template */
  postWorkersByIdReload(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostWorkersByIdReloadResponse> {
    return this.request('POST', `/workers/${encodeURIComponent(id)}/reload`, {
      ...options,
      route: '/workers/{id}/reload',
    });
  }

  /** Pause a worker, by id or name */
  postWorkersByIdPause(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostWorkersByIdPauseResponse> {
    return this.request('POST', `/workers/${encodeURIComponent(id)}/pause`, {
      ...options,
      route: '/workers/{id}/pause',
    });
  }

  /** Resume a worker, by id or name */
  postWorkersByIdResume(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostWorkersByIdResumeResponse> {
    return this.request('POST', `/workers/${encodeURIComponent(id)}/resume`, {
      ...options,
      route: '/workers/{id}/resume',
    });
  }

  /** Terminate a worker, by id or name */
  postWorkersByIdTerminate(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostWorkersByIdTerminateResponse> {
    return this.request(
      'POST',
      `/workers/${encodeURIComponent(id)}/terminate`,
      { ...options, route: '/workers/{id}/terminate' }
    );
  }

  /** Messages, oldest first */
  getMessages(
    query: GetMessagesQuery = {},
    options: RequestOptions = {}
  ): Promise<GetMessagesResponse> {
    return this.request('GET', `/messages`, {
      query,
      ...options,
      route: '/messages',
    });
  }

  /** Send a message as the user */
  postMessages(
    body: PostMessagesBody,
    options: RequestOptions = {}
  ): Promise<PostMessagesResponse> {
    return this.request('POST', `/messages`, {
      body,
      ...options,
      route: '/messages',
    });
  }

  /** A project's conversations */
  getMessagesBoard(
    query: GetMessagesBoardQuery,
    options: RequestOptions = {}
  ): Promise<GetMessagesBoardResponse> {
    return this.request('GET', `/messages/board`, {
      query,
      ...options,
      route: '/messages/board',
    });
  }

  /** A message */
  getMessagesById(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetMessagesByIdResponse> {
    return this.request('GET', `/messages/${encodeURIComponent(id)}`, {
      ...options,
      route: '/messages/{id}',
    });
  }

  /** Everything that waits for you */
  getInbox(
    query: GetInboxQuery = {},
    options: RequestOptions = {}
  ): Promise<GetInboxResponse> {
    return this.request('GET', `/inbox`, {
      query,
      ...options,
      route: '/inbox',
    });
  }

  /** An inbox item */
  getInboxById(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetInboxByIdResponse> {
    return this.request('GET', `/inbox/${encodeURIComponent(id)}`, {
      ...options,
      route: '/inbox/{id}',
    });
  }

  /** Answer an inbox item */
  postInboxByIdRespond(
    id: string,
    body: PostInboxByIdRespondBody,
    options: RequestOptions = {}
  ): Promise<PostInboxByIdRespondResponse> {
    return this.request('POST', `/inbox/${encodeURIComponent(id)}/respond`, {
      body,
      ...options,
      route: '/inbox/{id}/respond',
    });
  }

  /** Dismiss an inbox item */
  postInboxByIdDismiss(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostInboxByIdDismissResponse> {
    return this.request('POST', `/inbox/${encodeURIComponent(id)}/dismiss`, {
      ...options,
      route: '/inbox/{id}/dismiss',
    });
  }

  /** What to tell you of without looking: everything that waits for you and what ended; a kind on none is counted, not told */
  getNotifications(
    options: RequestOptions = {}
  ): Promise<GetNotificationsResponse> {
    return this.request('GET', `/notifications`, {
      ...options,
      route: '/notifications',
    });
  }

  /** Whether this browser is told while the web UI is closed, and the key to turn that on with */
  getNotificationsPhone(
    options: RequestOptions = {}
  ): Promise<GetNotificationsPhoneResponse> {
    return this.request('GET', `/notifications/phone`, {
      ...options,
      route: '/notifications/phone',
    });
  }

  /** Tell this browser while the web UI is closed (Web Push) */
  putNotificationsPhone(
    body: PutNotificationsPhoneBody,
    options: RequestOptions = {}
  ): Promise<PutNotificationsPhoneResponse> {
    return this.request('PUT', `/notifications/phone`, {
      body,
      ...options,
      route: '/notifications/phone',
    });
  }

  /** No longer tell this browser while the web UI is closed */
  deleteNotificationsPhone(
    options: RequestOptions = {}
  ): Promise<DeleteNotificationsPhoneResponse> {
    return this.request('DELETE', `/notifications/phone`, {
      ...options,
      route: '/notifications/phone',
    });
  }

  /** Send this browser a test notification */
  postNotificationsPhoneTest(
    options: RequestOptions = {}
  ): Promise<PostNotificationsPhoneTestResponse> {
    return this.request('POST', `/notifications/phone/test`, {
      ...options,
      route: '/notifications/phone/test',
    });
  }

  /** The phones that are told while the web UI is closed */
  getNotificationsPhones(
    query: GetNotificationsPhonesQuery = {},
    options: RequestOptions = {}
  ): Promise<GetNotificationsPhonesResponse> {
    return this.request('GET', `/notifications/phones`, {
      query,
      ...options,
      route: '/notifications/phones',
    });
  }

  /** Send a phone a test notification */
  postNotificationsPhonesByIdTest(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostNotificationsPhonesByIdTestResponse> {
    return this.request(
      'POST',
      `/notifications/phones/${encodeURIComponent(id)}/test`,
      { ...options, route: '/notifications/phones/{id}/test' }
    );
  }

  /** No longer tell a phone; it stays signed in */
  deleteNotificationsPhonesById(
    id: string,
    options: RequestOptions = {}
  ): Promise<DeleteNotificationsPhonesByIdResponse> {
    return this.request(
      'DELETE',
      `/notifications/phones/${encodeURIComponent(id)}`,
      { ...options, route: '/notifications/phones/{id}' }
    );
  }

  /** Position templates, and the files that are invalid */
  getPositions(
    query: GetPositionsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetPositionsResponse> {
    return this.request('GET', `/positions`, {
      query,
      ...options,
      route: '/positions',
    });
  }

  /** Validate a custom template and save it for the user */
  postPositions(
    body: PostPositionsBody,
    query: PostPositionsQuery = {},
    options: RequestOptions = {}
  ): Promise<PostPositionsResponse> {
    return this.request('POST', `/positions`, {
      body,
      query,
      ...options,
      route: '/positions',
    });
  }

  /** Replace your own copy of a template */
  putPositionsById(
    id: string,
    body: PutPositionsByIdBody,
    query: PutPositionsByIdQuery = {},
    options: RequestOptions = {}
  ): Promise<PutPositionsByIdResponse> {
    return this.request('PUT', `/positions/${encodeURIComponent(id)}`, {
      body,
      query,
      ...options,
      route: '/positions/{id}',
    });
  }

  /** A position template, with its source */
  getPositionsById(
    id: string,
    query: GetPositionsByIdQuery = {},
    options: RequestOptions = {}
  ): Promise<GetPositionsByIdResponse> {
    return this.request('GET', `/positions/${encodeURIComponent(id)}`, {
      query,
      ...options,
      route: '/positions/{id}',
    });
  }

  /** Let the workers of a template reach your own network */
  postPositionsByIdOwnNetwork(
    id: string,
    body: PostPositionsByIdOwnNetworkBody,
    query: PostPositionsByIdOwnNetworkQuery = {},
    options: RequestOptions = {}
  ): Promise<PostPositionsByIdOwnNetworkResponse> {
    return this.request(
      'POST',
      `/positions/${encodeURIComponent(id)}/own-network`,
      { body, query, ...options, route: '/positions/{id}/own-network' }
    );
  }

  /** Take back that the workers of a template may reach your own network, also in its earlier versions */
  deletePositionsByIdOwnNetwork(
    id: string,
    query: DeletePositionsByIdOwnNetworkQuery = {},
    options: RequestOptions = {}
  ): Promise<DeletePositionsByIdOwnNetworkResponse> {
    return this.request(
      'DELETE',
      `/positions/${encodeURIComponent(id)}/own-network`,
      { query, ...options, route: '/positions/{id}/own-network' }
    );
  }

  /** Playbooks, the files that are invalid or not used, and the positions that name one there is not */
  getPlaybooks(
    query: GetPlaybooksQuery = {},
    options: RequestOptions = {}
  ): Promise<GetPlaybooksResponse> {
    return this.request('GET', `/playbooks`, {
      query,
      ...options,
      route: '/playbooks',
    });
  }

  /** A playbook, with the text a worker reads */
  getPlaybooksById(
    id: string,
    query: GetPlaybooksByIdQuery = {},
    options: RequestOptions = {}
  ): Promise<GetPlaybooksByIdResponse> {
    return this.request('GET', `/playbooks/${encodeURIComponent(id)}`, {
      query,
      ...options,
      route: '/playbooks/{id}',
    });
  }

  /** The office's lessons, by position; `project` adds its own */
  getLessons(
    query: GetLessonsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetLessonsResponse> {
    return this.request('GET', `/lessons`, {
      query,
      ...options,
      route: '/lessons',
    });
  }

  /** Add a lesson to the office's, or with `project` to that project's; it can take the place of others */
  postLessons(
    body: PostLessonsBody,
    query: PostLessonsQuery = {},
    options: RequestOptions = {}
  ): Promise<PostLessonsResponse> {
    return this.request('POST', `/lessons`, {
      body,
      query,
      ...options,
      route: '/lessons',
    });
  }

  /** Lessons drafted from reviews that wait for you, oldest first */
  getLessonsProposals(
    query: GetLessonsProposalsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetLessonsProposalsResponse> {
    return this.request('GET', `/lessons/proposals`, {
      query,
      ...options,
      route: '/lessons/proposals',
    });
  }

  /** Write a drafted lesson, with your own text if you give one; workers get it from their next task on */
  postLessonsProposalsByIdApprove(
    id: string,
    body: PostLessonsProposalsByIdApproveBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostLessonsProposalsByIdApproveResponse> {
    return this.request(
      'POST',
      `/lessons/proposals/${encodeURIComponent(id)}/approve`,
      { body, ...options, route: '/lessons/proposals/{id}/approve' }
    );
  }

  /** Turn a drafted lesson down; one much like it is not proposed */
  postLessonsProposalsByIdReject(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostLessonsProposalsByIdRejectResponse> {
    return this.request(
      'POST',
      `/lessons/proposals/${encodeURIComponent(id)}/reject`,
      { ...options, route: '/lessons/proposals/{id}/reject' }
    );
  }

  /** Change the text of a lesson, which gives it another id */
  patchLessonsById(
    id: string,
    body: PatchLessonsByIdBody,
    query: PatchLessonsByIdQuery = {},
    options: RequestOptions = {}
  ): Promise<PatchLessonsByIdResponse> {
    return this.request('PATCH', `/lessons/${encodeURIComponent(id)}`, {
      body,
      query,
      ...options,
      route: '/lessons/{id}',
    });
  }

  /** Remove a lesson */
  deleteLessonsById(
    id: string,
    query: DeleteLessonsByIdQuery = {},
    options: RequestOptions = {}
  ): Promise<DeleteLessonsByIdResponse> {
    return this.request('DELETE', `/lessons/${encodeURIComponent(id)}`, {
      query,
      ...options,
      route: '/lessons/{id}',
    });
  }

  /** The facts the office remembers of you, oldest first */
  getMemory(options: RequestOptions = {}): Promise<GetMemoryResponse> {
    return this.request('GET', `/memory`, { ...options, route: '/memory' });
  }

  /** Have the office remember a fact; agents get it from their next turn on */
  postMemory(
    body: PostMemoryBody,
    options: RequestOptions = {}
  ): Promise<PostMemoryResponse> {
    return this.request('POST', `/memory`, {
      body,
      ...options,
      route: '/memory',
    });
  }

  /** Change a fact */
  patchMemoryById(
    id: string,
    body: PatchMemoryByIdBody,
    options: RequestOptions = {}
  ): Promise<PatchMemoryByIdResponse> {
    return this.request('PATCH', `/memory/${encodeURIComponent(id)}`, {
      body,
      ...options,
      route: '/memory/{id}',
    });
  }

  /** Remove a fact, and erase its text */
  deleteMemoryById(
    id: string,
    options: RequestOptions = {}
  ): Promise<DeleteMemoryByIdResponse> {
    return this.request('DELETE', `/memory/${encodeURIComponent(id)}`, {
      ...options,
      route: '/memory/{id}',
    });
  }

  /** Facts drafted from what you typed that wait for you, oldest first */
  getMemoryProposals(
    options: RequestOptions = {}
  ): Promise<GetMemoryProposalsResponse> {
    return this.request('GET', `/memory/proposals`, {
      ...options,
      route: '/memory/proposals',
    });
  }

  /** Have the office remember a drafted fact, with your own text if you give one */
  postMemoryProposalsByIdApprove(
    id: string,
    body: PostMemoryProposalsByIdApproveBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostMemoryProposalsByIdApproveResponse> {
    return this.request(
      'POST',
      `/memory/proposals/${encodeURIComponent(id)}/approve`,
      { body, ...options, route: '/memory/proposals/{id}/approve' }
    );
  }

  /** Turn a drafted fact down, and erase its text */
  postMemoryProposalsByIdReject(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostMemoryProposalsByIdRejectResponse> {
    return this.request(
      'POST',
      `/memory/proposals/${encodeURIComponent(id)}/reject`,
      { ...options, route: '/memory/proposals/{id}/reject' }
    );
  }

  /** The commits the office made of a project's work in your own git, oldest first */
  getProjectsByIdCommits(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdCommitsResponse> {
    return this.request('GET', `/projects/${encodeURIComponent(id)}/commits`, {
      ...options,
      route: '/projects/{id}/commits',
    });
  }

  /** Commit a project's work to a branch of your own git, as the preview showed it */
  postProjectsByIdCommits(
    id: string,
    body: PostProjectsByIdCommitsBody,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdCommitsResponse> {
    return this.request('POST', `/projects/${encodeURIComponent(id)}/commits`, {
      body,
      ...options,
      route: '/projects/{id}/commits',
    });
  }

  /** What a commit of a project's work in your own git would be; makes none */
  postProjectsByIdCommitsPreview(
    id: string,
    body: PostProjectsByIdCommitsPreviewBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdCommitsPreviewResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/commits/preview`,
      { body, ...options, route: '/projects/{id}/commits/preview' }
    );
  }

  /** What a push would send, and where it can go */
  getProjectsByIdCommitsPush(
    id: string,
    query: GetProjectsByIdCommitsPushQuery = {},
    options: RequestOptions = {}
  ): Promise<GetProjectsByIdCommitsPushResponse> {
    return this.request(
      'GET',
      `/projects/${encodeURIComponent(id)}/commits/push`,
      { query, ...options, route: '/projects/{id}/commits/push' }
    );
  }

  /** Push a commit and its branch to a remote, never with force */
  postProjectsByIdCommitsByCommitPush(
    id: string,
    commit: string,
    body: PostProjectsByIdCommitsByCommitPushBody,
    options: RequestOptions = {}
  ): Promise<PostProjectsByIdCommitsByCommitPushResponse> {
    return this.request(
      'POST',
      `/projects/${encodeURIComponent(id)}/commits/${encodeURIComponent(commit)}/push`,
      { body, ...options, route: '/projects/{id}/commits/{commit}/push' }
    );
  }

  /** Benchmark results: the published and shared ones and the office's own, and the files that are invalid */
  getBenchmarks(
    query: GetBenchmarksQuery = {},
    options: RequestOptions = {}
  ): Promise<GetBenchmarksResponse> {
    return this.request('GET', `/benchmarks`, {
      query,
      ...options,
      route: '/benchmarks',
    });
  }

  /** All that sharing one of the office's own results makes public, and where to send it; sends nothing */
  getBenchmarksByIdShare(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetBenchmarksByIdShareResponse> {
    return this.request('GET', `/benchmarks/${encodeURIComponent(id)}/share`, {
      ...options,
      route: '/benchmarks/{id}/share',
    });
  }

  /** What you said of benchmark results side by side, by model and by test, and how many pairs are left */
  getBenchmarkComparisons(
    options: RequestOptions = {}
  ): Promise<GetBenchmarkComparisonsResponse> {
    return this.request('GET', `/benchmark-comparisons`, {
      ...options,
      route: '/benchmark-comparisons',
    });
  }

  /** What two models made of the same test, without their names: the pair that waits for a verdict, or a new one */
  postBenchmarkComparisons(
    body: PostBenchmarkComparisonsBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostBenchmarkComparisonsResponse> {
    return this.request('POST', `/benchmark-comparisons`, {
      body,
      ...options,
      route: '/benchmark-comparisons',
    });
  }

  /** A file of one side: text, or a picture in base64 */
  getBenchmarkComparisonsByIdFile(
    id: string,
    query: GetBenchmarkComparisonsByIdFileQuery,
    options: RequestOptions = {}
  ): Promise<GetBenchmarkComparisonsByIdFileResponse> {
    return this.request(
      'GET',
      `/benchmark-comparisons/${encodeURIComponent(id)}/file`,
      { query, ...options, route: '/benchmark-comparisons/{id}/file' }
    );
  }

  /** Say which is better, and learn which models made them; giving it again changes it */
  postBenchmarkComparisonsByIdVerdict(
    id: string,
    body: PostBenchmarkComparisonsByIdVerdictBody,
    options: RequestOptions = {}
  ): Promise<PostBenchmarkComparisonsByIdVerdictResponse> {
    return this.request(
      'POST',
      `/benchmark-comparisons/${encodeURIComponent(id)}/verdict`,
      { body, ...options, route: '/benchmark-comparisons/{id}/verdict' }
    );
  }

  /** Runs of the benchmark on the machine of the office, the newest first, also those started in a terminal */
  getBenchmarkRuns(
    options: RequestOptions = {}
  ): Promise<GetBenchmarkRunsResponse> {
    return this.request('GET', `/benchmark-runs`, {
      ...options,
      route: '/benchmark-runs',
    });
  }

  /** Start a run, one at a time: of the office's own configuration, unless base or swap says otherwise. It can cost money: see /benchmark-runs/preview */
  postBenchmarkRuns(
    body: PostBenchmarkRunsBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostBenchmarkRunsResponse> {
    return this.request('POST', `/benchmark-runs`, {
      body,
      ...options,
      route: '/benchmark-runs',
    });
  }

  /** What a run would do, take and cost; runs nothing */
  postBenchmarkRunsPreview(
    body: PostBenchmarkRunsPreviewBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostBenchmarkRunsPreviewResponse> {
    return this.request('POST', `/benchmark-runs/preview`, {
      body,
      ...options,
      route: '/benchmark-runs/preview',
    });
  }

  /** Stop a run; what it has done is kept, and it can go on. Without an id, the one that is starting */
  postBenchmarkRunsStop(
    body: PostBenchmarkRunsStopBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostBenchmarkRunsStopResponse> {
    return this.request('POST', `/benchmark-runs/stop`, {
      body,
      ...options,
      route: '/benchmark-runs/stop',
    });
  }

  /** The templates of the messages the office sends */
  getMessageTemplates(
    options: RequestOptions = {}
  ): Promise<GetMessageTemplatesResponse> {
    return this.request('GET', `/message-templates`, {
      ...options,
      route: '/message-templates',
    });
  }

  /** A message template, with its source and the shipped one */
  getMessageTemplatesById(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetMessageTemplatesByIdResponse> {
    return this.request('GET', `/message-templates/${encodeURIComponent(id)}`, {
      ...options,
      route: '/message-templates/{id}',
    });
  }

  /** Save your own version of a message template, used from the next message on */
  putMessageTemplatesById(
    id: string,
    body: PutMessageTemplatesByIdBody,
    options: RequestOptions = {}
  ): Promise<PutMessageTemplatesByIdResponse> {
    return this.request('PUT', `/message-templates/${encodeURIComponent(id)}`, {
      body,
      ...options,
      route: '/message-templates/{id}',
    });
  }

  /** Remove your own version, so the shipped one is used again */
  deleteMessageTemplatesById(
    id: string,
    options: RequestOptions = {}
  ): Promise<DeleteMessageTemplatesByIdResponse> {
    return this.request(
      'DELETE',
      `/message-templates/${encodeURIComponent(id)}`,
      { ...options, route: '/message-templates/{id}' }
    );
  }

  /** Configured backends */
  getBackends(
    query: GetBackendsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetBackendsResponse> {
    return this.request('GET', `/backends`, {
      query,
      ...options,
      route: '/backends',
    });
  }

  /** Add a backend */
  postBackends(
    body: PostBackendsBody,
    options: RequestOptions = {}
  ): Promise<PostBackendsResponse> {
    return this.request('POST', `/backends`, {
      body,
      ...options,
      route: '/backends',
    });
  }

  /** A backend */
  getBackendsById(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetBackendsByIdResponse> {
    return this.request('GET', `/backends/${encodeURIComponent(id)}`, {
      ...options,
      route: '/backends/{id}',
    });
  }

  /** Change a backend */
  patchBackendsById(
    id: string,
    body: PatchBackendsByIdBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PatchBackendsByIdResponse> {
    return this.request('PATCH', `/backends/${encodeURIComponent(id)}`, {
      body,
      ...options,
      route: '/backends/{id}',
    });
  }

  /** Remove a backend; refused while anything uses it */
  deleteBackendsById(
    id: string,
    options: RequestOptions = {}
  ): Promise<DeleteBackendsByIdResponse> {
    return this.request('DELETE', `/backends/${encodeURIComponent(id)}`, {
      ...options,
      route: '/backends/{id}',
    });
  }

  /** The models a backend offers */
  getBackendsByIdModels(
    id: string,
    query: GetBackendsByIdModelsQuery = {},
    options: RequestOptions = {}
  ): Promise<GetBackendsByIdModelsResponse> {
    return this.request('GET', `/backends/${encodeURIComponent(id)}/models`, {
      query,
      ...options,
      route: '/backends/{id}/models',
    });
  }

  /** Check that a backend answers */
  postBackendsByIdTest(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostBackendsByIdTestResponse> {
    return this.request('POST', `/backends/${encodeURIComponent(id)}/test`, {
      ...options,
      route: '/backends/{id}/test',
    });
  }

  /** What credit is left at its provider, read at most every 5 minutes */
  getBackendsByIdCredit(
    id: string,
    options: RequestOptions = {}
  ): Promise<GetBackendsByIdCreditResponse> {
    return this.request('GET', `/backends/${encodeURIComponent(id)}/credit`, {
      ...options,
      route: '/backends/{id}/credit',
    });
  }

  /** Read now what credit is left at its provider */
  postBackendsByIdCredit(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostBackendsByIdCreditResponse> {
    return this.request('POST', `/backends/${encodeURIComponent(id)}/credit`, {
      ...options,
      route: '/backends/{id}/credit',
    });
  }

  /** Resume the agents paused because a backend could not be used */
  postBackendsByIdResume(
    id: string,
    options: RequestOptions = {}
  ): Promise<PostBackendsByIdResumeResponse> {
    return this.request('POST', `/backends/${encodeURIComponent(id)}/resume`, {
      ...options,
      route: '/backends/{id}/resume',
    });
  }

  /** Providers that can be connected in one step: hosted ones with an API key, local servers by their address */
  getProviders(options: RequestOptions = {}): Promise<GetProvidersResponse> {
    return this.request('GET', `/providers`, {
      ...options,
      route: '/providers',
    });
  }

  /** Set up a backend for a provider with a key or its address, test it and list its models */
  postProvidersByIdConnect(
    id: string,
    body: PostProvidersByIdConnectBody | undefined = {},
    options: RequestOptions = {}
  ): Promise<PostProvidersByIdConnectResponse> {
    return this.request(
      'POST',
      `/providers/${encodeURIComponent(id)}/connect`,
      { body, ...options, route: '/providers/{id}/connect' }
    );
  }

  /** The office settings in config.yaml, and which wait for a restart */
  getSettings(options: RequestOptions = {}): Promise<GetSettingsResponse> {
    return this.request('GET', `/settings`, { ...options, route: '/settings' });
  }

  /** Change settings in config.yaml; most apply at once */
  patchSettings(
    body: PatchSettingsBody,
    query: PatchSettingsQuery = {},
    options: RequestOptions = {}
  ): Promise<PatchSettingsResponse> {
    return this.request('PATCH', `/settings`, {
      body,
      query,
      ...options,
      route: '/settings',
    });
  }

  /** Keep the new server settings that are on trial */
  postSettingsServerKeep(
    options: RequestOptions = {}
  ): Promise<PostSettingsServerKeepResponse> {
    return this.request('POST', `/settings/server/keep`, {
      ...options,
      route: '/settings/server/keep',
    });
  }

  /** Put the server settings back as they were before the trial, and restart with them now */
  postSettingsServerUndo(
    options: RequestOptions = {}
  ): Promise<PostSettingsServerUndoResponse> {
    return this.request('POST', `/settings/server/undo`, {
      ...options,
      route: '/settings/server/undo',
    });
  }

  /** The names new workers get, in this order */
  getSettingsNames(
    options: RequestOptions = {}
  ): Promise<GetSettingsNamesResponse> {
    return this.request('GET', `/settings/names`, {
      ...options,
      route: '/settings/names',
    });
  }

  /** Replace the names new workers get; workers keep theirs */
  putSettingsNames(
    body: PutSettingsNamesBody,
    options: RequestOptions = {}
  ): Promise<PutSettingsNamesResponse> {
    return this.request('PUT', `/settings/names`, {
      body,
      ...options,
      route: '/settings/names',
    });
  }

  /** The backups in the folder for them, newest first */
  getBackups(options: RequestOptions = {}): Promise<GetBackupsResponse> {
    return this.request('GET', `/backups`, { ...options, route: '/backups' });
  }

  /** Make a backup now, check it, and remove those not to be kept any more */
  postBackups(options: RequestOptions = {}): Promise<PostBackupsResponse> {
    return this.request('POST', `/backups`, { ...options, route: '/backups' });
  }

  /** Read a backup whole, and say what is in it */
  postBackupsCheck(
    body: PostBackupsCheckBody,
    options: RequestOptions = {}
  ): Promise<PostBackupsCheckResponse> {
    return this.request('POST', `/backups/check`, {
      body,
      ...options,
      route: '/backups/check',
    });
  }

  /** The search service behind the workers' `web_search`, and those to choose from */
  getWebSearch(options: RequestOptions = {}): Promise<GetWebSearchResponse> {
    return this.request('GET', `/web-search`, {
      ...options,
      route: '/web-search',
    });
  }

  /** Turn `web_search` off and remove the stored keys */
  deleteWebSearch(
    options: RequestOptions = {}
  ): Promise<DeleteWebSearchResponse> {
    return this.request('DELETE', `/web-search`, {
      ...options,
      route: '/web-search',
    });
  }

  /** Choose the search service and give its key, then test it with one search, which counts towards your plan */
  postWebSearchConnect(
    body: PostWebSearchConnectBody,
    options: RequestOptions = {}
  ): Promise<PostWebSearchConnectResponse> {
    return this.request('POST', `/web-search/connect`, {
      body,
      ...options,
      route: '/web-search/connect',
    });
  }
}
