/**
 * What the API shows of each resource. A field that isn't named here never
 * leaves the office, whatever the internal object holds.
 */
import {
  ROUTINE_KINDS,
  ROUTINE_STATUSES,
  RUN_OUTCOMES,
  WEEKDAYS,
} from '@svanschooten/ai-office-core/routines';
import {
  OUTGOING_KINDS,
  CONNECTION_SERVICE_IDS,
  CONNECTION_CALL_STATES,
  QUESTION_FIELD_KINDS,
  TOOL_STATES,
} from '@svanschooten/ai-office-core/connections';
import { EDITOR_IDS } from '@svanschooten/ai-office-core/desktop';
import {
  CHECKPOINT_KINDS,
  CHECKPOINT_STATUSES,
} from '@svanschooten/ai-office-core/checkpoints';
import {
  NOTIFICATION_CHOICES,
  NOTIFICATION_KIND_IDS,
  type NotificationChoice,
  NOTIFICATION_WAY_IDS,
} from '@svanschooten/ai-office-core/notifications';
import {
  BENCHMARK_ERAS,
  BENCHMARK_TESTS,
} from '@svanschooten/ai-office-core/benchmarks';
import { VERDICTS } from '@svanschooten/ai-office-core/benchmark-comparisons';
import { SEARCH_SERVICE_IDS } from '@svanschooten/ai-office-core/config/web-search';
import { z } from 'zod';
import { TEXT_RULES } from '@svanschooten/ai-office-core/text-rule';
import { SCOPES } from '@svanschooten/ai-office-core/auth';
import { CHECK_OUTCOMES } from '@svanschooten/ai-office-core/checks';
import {
  GlobalConfigSchema,
  PositionSchema,
} from '@svanschooten/ai-office-core/config/schemas';
import { CHECK_STATUSES } from '@svanschooten/ai-office-core/diagnosis';
import { EVENT_TYPES } from '@svanschooten/ai-office-core/events';
import { TEAM_STATES } from '@svanschooten/ai-office-core/lifecycle';
import { POSITION_ROLES } from '@svanschooten/ai-office-core/roles';
import {
  LEFT_OUT_REASONS,
  SAVE_POINT_REASONS,
} from '@svanschooten/ai-office-core/save-points';
import { TASK_STATUSES } from '@svanschooten/ai-office-core/tasks';
import { shownText, splitAttached } from '../../runtime/attached-text';

const PROJECT_STATES = [
  'draft',
  'analyzing',
  'proposed',
  'staffing',
  'planning',
  'awaiting_plan_approval',
  'executing',
  'completed',
  'archived',
  'paused',
  'failed',
  'cancelled',
] as const;

const Fields = z.record(z.string(), z.unknown());

const Budget = z
  .object({
    tokens: z.number().optional(),
    cost: z.number().optional(),
    workerTokens: z.number().optional(),
    warned: z.boolean().optional(),
  })
  .meta({ id: 'ProjectBudget' });

/** Text that may hold the user's words with files: shown with their names. */
const UserText = z.string().overwrite(shownText);

export const ProjectResource = z
  .object({
    id: z.string(),
    /** `job` is a small job: one worker, without a team or a plan. */
    kind: z.literal('job').optional(),
    name: z.string().optional(),
    description: z.string(),
    /** The names of the files sent with the description. */
    attached: z.array(z.string()).optional(),
    rootDirectory: z.string(),
    details: z.string().optional(),
    questions: z.array(z.string()).optional(),
    ambiguities: z.array(z.string()).optional(),
    /** The ambiguities the user dismissed. */
    dismissed: z.array(z.string()).optional(),
    /** By the text of the question or ambiguity. */
    answers: z.record(z.string(), UserText).optional(),
    status: z.enum(PROJECT_STATES),
    teamId: z.string().optional(),
    pausedFrom: z.enum(PROJECT_STATES).optional(),
    pauseReason: z
      .enum([
        'budget',
        'project_manager',
        'recovered_after_crash',
        'restored',
        'office_folder',
        'text_rule',
      ])
      .optional(),
    budget: Budget.optional(),
    /** Whether lessons are drafted from it; the office's setting if unset. */
    draftLessons: z.boolean().optional(),
    /** Its agents don't get what the office remembers of you. */
    withoutMemory: z.boolean().optional(),
    /** Which models may get its text; any when unset. */
    textRule: z.enum(TEXT_RULES).optional(),
    /** Commits of its work have no sign-off. */
    withoutSignOff: z.boolean().optional(),
    /** The most checkpoints its plan may propose; the office's if unset. */
    maxCheckpoints: z.number().int().optional(),
    /** When you accepted the result of a completed project. */
    acceptedAt: z.string().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .overwrite(project => {
    const { text, files } = splitAttached(project.description);
    return files.length === 0
      ? project
      : { ...project, description: text, attached: files };
  })
  .meta({ id: 'Project' });

/** By the clock of the office's computer; every day when it names none. */
export const ScheduleResource = z
  .strictObject({
    /** `HH:MM`, one or more. */
    at: z
      .array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'is not a time'))
      .min(1)
      .max(24),
    weekdays: z.array(z.enum(WEEKDAYS)).min(1).max(7).optional(),
    /** From 1 to 31; the last day of a month that is shorter. */
    monthDays: z
      .array(z.number().int().min(1).max(31))
      .min(1)
      .max(31)
      .optional(),
  })
  .meta({ id: 'Schedule' });

const RunBudget = z.object({
  tokens: z.number().optional(),
  cost: z.number().optional(),
});

export const RoutineRunResource = z
  .object({
    /** From 1, within its routine. */
    number: z.number().int(),
    routineId: z.string(),
    /** The time it was for; unset when you started it. */
    dueAt: z.string().optional(),
    startedAt: z.string(),
    endedAt: z.string().optional(),
    outcome: z.enum(RUN_OUTCOMES),
    /** The job or project that it made. */
    projectId: z.string().optional(),
    /** Why it went wrong or was skipped. */
    note: z.string().optional(),
    /** What its models used, input and output. */
    tokens: z.number(),
    /** In US dollars, where the models have a price. */
    cost: z.number(),
  })
  .meta({ id: 'RoutineRun' });

const GrantResource = z.object({
  connection: z.string(),
  /** All workers when unset. */
  positions: z.array(z.string()).optional(),
});

export const RoutineResource = z
  .object({
    /** `R1`, `R2`, … */
    id: z.string(),
    name: z.string(),
    kind: z.enum(ROUTINE_KINDS),
    description: z.string(),
    rootDirectory: z.string(),
    schedule: ScheduleResource,
    /** What one run may use; `budgets.job` for a small job without. */
    budget: RunBudget.optional(),
    position: z.string().optional(),
    backend: z.string().optional(),
    model: z.string().optional(),
    /** What each run has from outside. */
    connections: z.array(GrantResource).optional(),
    /** Which models may get the text of its runs; the office's setting when unset. */
    textRule: z.enum(TEXT_RULES).optional(),
    /** False when its workers may not use the web. */
    web: z.boolean().optional(),
    /** `stopped` is by the office, after runs that went wrong. */
    status: z.enum(ROUTINE_STATUSES),
    /** Runs in a row that went wrong. */
    failures: z.number().int(),
    /** Unset when it isn't on. */
    nextAt: z.string().optional(),
    lastRun: RoutineRunResource.optional(),
    createdAt: z.string(),
  })
  .meta({ id: 'Routine' });

const ToolText = {
  name: z.string(),
  description: z.string(),
  /** The arguments it takes, as a JSON schema. */
  inputSchema: z.record(z.string(), z.unknown()),
  /** What the server says of it; nobody checked that. */
  claim: z.enum(['reads', 'changes', 'none']),
};

export const ConnectionToolResource = z
  .object({
    ...ToolText,
    /** Of this text; name it to turn the tool on. */
    version: z.string(),
    /**
     * `changed` and `gone` are off by themselves: it is not what you agreed
     * to any more.
     */
    state: z.enum(TOOL_STATES),
    /** Each call waits for you; else it is allowed. */
    ask: z.boolean(),
    /** What you agreed to, when that is something else. */
    agreed: z.object(ToolText).optional(),
  })
  .meta({ id: 'McpTool' });

export const ConnectionResource = z
  .object({
    id: z.string(),
    url: z.string(),
    /** Its address may be of the office's computer or the local network. */
    local: z.boolean(),
    keySource: z.enum(['env', 'secret', 'sign-in', 'none']),
    /** Signed in with Google: whether it may also send and change. */
    sending: z.boolean().optional(),
    keyEnv: z.string().optional(),
    /** What went wrong the last time, until it works again. */
    problem: z.string().optional(),
    checkedAt: z.string(),
    createdAt: z.string(),
    tools: z.array(ConnectionToolResource),
    /** The projects that have it. */
    projects: z.array(z.string()),
  })
  .meta({ id: 'McpConnection' });

export const ConnectionServiceResource = z
  .object({
    id: z.enum(CONNECTION_SERVICE_IDS),
    name: z.string(),
    url: z.string(),
    /** The environment variable its own tools read the key from. */
    env: z.string(),
    /** Whether `sending` gives it an address with tools that send too. */
    can_send: z.boolean(),
    /** Which kind of key to create for sending. */
    sending_key_advice: z.string().optional(),
    /** Whether that variable is set where the daemon runs. */
    env_set: z.boolean(),
    /** Where to create a key, and which kind. */
    keys_url: z.string(),
    key_advice: z.string(),
    /** Set when you sign in in place of giving a key; `keys_url` sets it up. */
    sign_in: z.literal('google').optional(),
    /** With `sign_in`: whether the office has your Google client. */
    client_set: z.boolean().optional(),
  })
  .meta({ id: 'ConnectionService' });

export const SignInResource = z
  .object({
    id: z.string(),
    state: z.enum(['waiting', 'done', 'failed']),
    /** Why it failed. */
    problem: z.string().optional(),
    /** Rights that were asked and not given. */
    missing: z.array(z.string()).optional(),
  })
  .meta({ id: 'SignIn' });

export const ProjectConnectionsResource = z
  .object({
    connections: z.array(GrantResource),
    /** Whether workers may use the web, also from a sandbox. */
    web: z.boolean(),
    /** The backends its text goes to, with what tools answer. */
    backends: z.array(z.string()),
  })
  .meta({ id: 'ProjectConnections' });

const QuestionValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
]);

const ServiceQuestionResource = z
  .object({
    /** Of this question: the answer has to name it. */
    id: z.string(),
    /** Written by the service, as are the fields. */
    text: z.string(),
    /** None when a yes is enough. */
    fields: z.array(
      z.object({
        name: z.string(),
        label: z.string(),
        hint: z.string().optional(),
        kind: z.enum(QUESTION_FIELD_KINDS),
        options: z
          .array(z.object({ value: z.string(), label: z.string() }))
          .optional(),
        required: z.boolean(),
        /** What the service suggests. */
        usual: QuestionValueSchema.optional(),
      })
    ),
    /** After this the office says no. */
    until: z.string(),
  })
  .meta({ id: 'ServiceQuestion' });

export const AnswerBody = z.strictObject({
  /** The id of the question that this answers. */
  question: z.string(),
  yes: z.boolean(),
  /** By the name of the field. */
  values: z
    .record(z.string().max(200), QuestionValueSchema)
    .refine(
      values => JSON.stringify(values).length <= 20_000,
      'is too long together'
    )
    .optional(),
});

export const ConnectionCallResource = z
  .object({
    id: z.string(),
    projectId: z.string(),
    projectName: z.string().optional(),
    workerId: z.string(),
    workerName: z.string(),
    connection: z.string(),
    /** Unset once the connection is gone. */
    url: z.string().optional(),
    tool: z.string(),
    version: z.string(),
    /** All that is sent. */
    arguments: z.record(z.string(), z.unknown()),
    state: z.enum(CONNECTION_CALL_STATES),
    /** Of the service, while the call is in `asks`. */
    question: ServiceQuestionResource.optional(),
    /** Why it was closed or refused. */
    note: z.string().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'ConnectionCall' });

export const OutgoingResource = z
  .object({
    number: z.number().int(),
    at: z.string(),
    workerId: z.string(),
    kind: z.enum(OUTGOING_KINDS),
    /** The tool as `github/issue_read`, the address, or the search. */
    target: z.string(),
    /** The arguments of a call, as they were sent. */
    sent: z.record(z.string(), z.unknown()).optional(),
  })
  .meta({ id: 'Outgoing' });

const TeamSlot = z
  .object({
    slot_id: z.string(),
    role: z.enum(POSITION_ROLES),
    template_id: z.string(),
    template_version: z.string(),
    variables: z.record(z.string(), z.string()),
    backend: z.string(),
    model: z.string(),
    reason: z.string(),
    /** Set in a proposal when the position opens the sandbox's network. */
    network: z.enum(['egress', 'own_network']).optional(),
  })
  .meta({ id: 'TeamSlot' });

export const ChangeAskedResource = z
  .object({
    project: ProjectResource,
    /** The change on the task board. */
    taskId: z.string(),
  })
  .meta({ id: 'ChangeAsked' });

export const TeamResource = z
  .object({
    projectId: z.string(),
    status: z.enum(TEAM_STATES),
    proposal: z
      .object({ slots: z.array(TeamSlot), budget: Budget.optional() })
      .optional(),
    workstreams: z
      .array(
        z.object({
          name: z.string(),
          managerId: z.string(),
          workerIds: z.array(z.string()),
        })
      )
      .optional(),
  })
  .meta({ id: 'Team' });

export const TeamProposalResource = z
  .object({
    projectId: z.string(),
    teamId: z.string(),
    status: z.string(),
    project_managers: z.number(),
    slots: z.array(TeamSlot),
    budget: Budget.optional(),
    /** The CEO thinks one worker can do it, as a small job. */
    smallJob: z.literal(true).optional(),
  })
  .meta({ id: 'TeamProposal' });

/** The scripts of a check that were changed, and are right as they are. */
export const AcceptedScripts = z
  .object({ files: z.array(z.string()) })
  .meta({ id: 'AcceptedScripts' });

const CheckResultResource = z
  .object({
    id: z.string(),
    /** Empty for a check that is not defined any more. */
    command: z.string(),
    required: z.boolean(),
    timeoutSeconds: z.number().optional(),
    image: z.string().optional(),
    outcome: z.enum(CHECK_OUTCOMES),
    /** Unset when it did not run, or was stopped at its timeout. */
    exitCode: z.number().optional(),
    timedOut: z.boolean().optional(),
    durationMs: z.number().optional(),
    /** The end of what it printed. */
    output: z.string().optional(),
    /** Why it did not run. */
    reason: z.string().optional(),
    /** Scripts it runs that were changed since the work started. */
    changed: z.array(z.string()).optional(),
  })
  .meta({ id: 'CheckResult' });

export const TaskResource = z
  .object({
    id: z.string(),
    projectId: z.string(),
    workstream: z.string().optional(),
    title: z.string(),
    description: UserText,
    owner: z.string().optional(),
    status: z.enum(TASK_STATUSES),
    dependsOn: z.array(z.string()),
    definitionOfDone: z.string(),
    note: UserText.optional(),
    /** Ids of the checks it must pass; all that apply when unset. */
    checks: z.array(z.string()).optional(),
    /** The last time its checks ran. */
    checkRun: z
      .object({
        at: z.string(),
        results: z.array(CheckResultResource),
        /** How often they sent it back since it was last handed out. */
        bounces: z.number().int(),
      })
      .optional(),
    createdBy: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'Task' });

const IgnoreChangesResource = z.object({
  /** The `.gitignore` files that are new, changed or gone. */
  changed: z.array(z.string()),
  /** Files that weren't ignored before; of a folder, how many in it. */
  hidden: z.array(z.object({ path: z.string(), files: z.number().int() })),
  /** How many files are hidden, those not in the list included. */
  count: z.number().int(),
  /** There are more: they weren't all counted. */
  atLeast: z.literal(true).optional(),
});

export const SavePointResource = z
  .object({
    /** `S1`, `S2`, … within its project. */
    id: z.string(),
    projectId: z.string(),
    createdAt: z.string(),
    reason: z.enum(SAVE_POINT_REASONS),
    /** The accepted task, for the reason `task`. */
    taskId: z.string().optional(),
    /** The checkpoint reached, for the reason `checkpoint`. */
    checkpoint: z.string().optional(),
    /** The save point gone back to, for the reason `before_restore`. */
    restored: z.string().optional(),
    files: z.number().int(),
    /** What it doesn't have, next to what a `.gitignore` names. */
    leftOut: z.array(
      z.object({ path: z.string(), why: z.enum(LEFT_OUT_REASONS) })
    ),
    /** `leftOut` has the first ones only. */
    leftOutCount: z.number().int(),
    /** What changes to `.gitignore` hide since the first save point. */
    ignored: IgnoreChangesResource.optional(),
    /** Why it could not be made: it can't be used. */
    error: z.string().optional(),
  })
  .meta({ id: 'SavePoint' });

export const CheckpointResource = z
  .object({
    /** `C1`, `C2`, … within its project. */
    id: z.string(),
    projectId: z.string(),
    kind: z.enum(CHECKPOINT_KINDS),
    /** When it comes, in words. */
    text: z.string(),
    /** In US dollars; only of the kind `cost`. */
    amount: z.number().optional(),
    /** Whether the work waits for you; if not, it only notifies. */
    approval: z.boolean(),
    /** Why the project manager proposed it, in its words. */
    reason: z.string().optional(),
    status: z.enum(CHECKPOINT_STATUSES),
    /** The tasks that must be finished for it. */
    after: z.array(z.string()),
    /** Tasks that may go on while it isn't answered. */
    meanwhile: z.array(z.string()),
    /** The tasks that came along, as those it is for build on them. */
    needs: z.array(z.string()),
    /** The unfinished tasks that can't start because of it. */
    holds: z.array(z.string()),
    /** Those it is for that were cancelled. */
    cancelled: z.array(z.string()),
    /**
     * The unanswered one that the project manager says it comes after, when
     * you added it while the work ran.
     */
    comesAfter: z.string().optional(),
    /** How often it was answered; for `milestones`. */
    rounds: z.number().int(),
    /** The save point made when it was reached. */
    savePoint: z.string().optional(),
    /** The save point to compare with; the first one when left out. */
    since: z.string().optional(),
    createdAt: z.string(),
    reachedAt: z.string().optional(),
    answeredAt: z.string().optional(),
  })
  .meta({ id: 'Checkpoint' });

export const FileChangesResource = z
  .object({
    from: z.string(),
    /** Unset for the files as they are now. */
    to: z.string().optional(),
    files: z.array(
      z.object({
        path: z.string(),
        change: z.enum(['added', 'changed', 'removed']),
        /** Lines; both unset for a file that isn't text. */
        added: z.number().int().optional(),
        removed: z.number().int().optional(),
      })
    ),
    /** `files` has the first ones only. */
    count: z.number().int(),
    /** Lines, over all files. */
    added: z.number().int(),
    removed: z.number().int(),
    /** The changes as text, when asked for: what workers wrote. */
    patch: z.string().optional(),
    /** The text was asked for, and is too long to give. */
    patchTooLarge: z.literal(true).optional(),
    /**
     * What changes to `.gitignore` hide. Not with `file`, nor between two
     * save points when `from` isn't the first.
     */
    ignored: IgnoreChangesResource.optional(),
  })
  .meta({ id: 'FileChanges' });

const LeftOutResource = z.object({
  path: z.string(),
  why: z.enum(LEFT_OUT_REASONS),
});

export const CommitPreviewResource = z
  .object({
    branch: z.string(),
    /** The branch isn't there yet. */
    isNew: z.boolean(),
    /** The commit it goes on; unset for the first of a repository. */
    onto: z.string().optional(),
    author: z.string(),
    /** With the sign-off, if there is one; you can send another text. */
    message: z.string(),
    /** From the project's folder; the first ones only. */
    files: z.array(
      z.object({
        path: z.string(),
        change: z.enum(['added', 'changed', 'removed']),
        /** Holds work of your own too, from before the project. */
        yours: z.literal(true).optional(),
      })
    ),
    count: z.number().int(),
    leftOut: z.array(LeftOutResource),
    /** The repository has hooks, which don't run. */
    hooks: z.boolean(),
    /** Its workers may still be changing files. */
    working: z.boolean(),
    /** To send along with what you agree to. */
    version: z.string(),
  })
  .meta({ id: 'CommitPreview' });

export const ProjectCommitResource = z
  .object({
    /** `C1`, `C2`, … within its project. */
    id: z.string(),
    projectId: z.string(),
    /** What git calls it. */
    commit: z.string(),
    branch: z.string(),
    title: z.string(),
    files: z.number().int(),
    createdAt: z.string(),
    /** The address it was pushed to last. */
    pushedTo: z.string().optional(),
    pushedAt: z.string().optional(),
  })
  .meta({ id: 'ProjectCommit' });

export const PushPreviewResource = z
  .object({
    commit: ProjectCommitResource,
    /** Those with one address: git pushes to all that a remote has. */
    remotes: z.array(
      z.object({
        name: z.string(),
        url: z.string(),
        /** Commits of your own that go along, as they aren't there yet. */
        along: z.object({
          count: z.number().int(),
          /** Newest first; the first ones only. */
          commits: z.array(z.object({ commit: z.string(), title: z.string() })),
        }),
      })
    ),
  })
  .meta({ id: 'PushPreview' });

export const FolderListingResource = z
  .object({
    /** Empty for the project's own folder. */
    folder: z.string(),
    /** The save point; unset for the files as they are now. */
    at: z.string().optional(),
    /** Folders first. */
    entries: z.array(
      z.object({
        /** From the project's folder. */
        path: z.string(),
        type: z.enum(['folder', 'file', 'link']),
        /** In bytes; only of a file. */
        size: z.number().int().optional(),
      })
    ),
    /** `entries` has the first ones only. */
    count: z.number().int(),
    /** What is there and not shown, next to what a `.gitignore` names. */
    leftOut: z.array(LeftOutResource),
  })
  .meta({ id: 'FolderListing' });

export const FileTextResource = z
  .object({
    path: z.string(),
    at: z.string().optional(),
    size: z.number().int(),
    /** What a worker wrote. Unset for a file that is too long, or isn't text. */
    text: z.string().optional(),
    why: z.enum(['large', 'binary', 'link']).optional(),
  })
  .meta({ id: 'FileText' });

export const FileDownloadResource = z
  .object({
    /** To save it under. */
    name: z.string(),
    size: z.number().int(),
    /** The bytes, in base64. */
    content: z.string(),
  })
  .meta({ id: 'FileDownload' });

export const DesktopResource = z
  .object({
    available: z.boolean(),
    /** Why nothing can be opened. */
    why: z.string().optional(),
    /** The editors that were found. */
    editors: z.array(z.object({ id: z.enum(EDITOR_IDS), name: z.string() })),
    /** The one used unless another is asked for. */
    editor: z.enum(EDITOR_IDS).optional(),
    /** Whether the browser that asks is on that computer, and so may. */
    here: z.boolean(),
  })
  .meta({ id: 'Desktop' });

const TaskReturnResource = z.object({
  id: z.string(),
  title: z.string(),
  from: z.enum(TASK_STATUSES),
  to: z.enum(TASK_STATUSES),
});

export const RestorePreviewResource = z
  .object({
    savePoint: SavePointResource,
    /** From how the files are now to how they were. */
    changes: FileChangesResource,
    /** Tasks whose status changes. */
    tasks: z.array(TaskReturnResource),
    /** Left out of the save point, so they stay as they are: the first ones. */
    stays: z.array(z.string()),
    staysCount: z.number().int(),
    /** Files that aren't saved, in the way of those that come back. */
    blocked: z.array(z.string()),
    /** Give it to go back: refused when something changed since. */
    version: z.string(),
  })
  .meta({ id: 'RestorePreview' });

export const RestoredResource = z
  .object({
    savePoint: SavePointResource,
    /** Made beforehand; going back to it undoes this. */
    before: SavePointResource,
    /** How many files changed. */
    files: z.number().int(),
    tasks: z.array(TaskReturnResource),
  })
  .meta({ id: 'Restored' });

export const PlanResource = z
  .object({
    projectId: z.string(),
    status: z.enum(PROJECT_STATES),
    /** The Plan section of project.md, as markdown; empty without one. */
    plan: z.string(),
    /** Names this plan, to approve or reject it and no other. */
    version: z.string(),
    /** Whether there is no plan in it yet: nothing, or only headings. */
    empty: z.boolean(),
  })
  .meta({ id: 'Plan' });

export const AnswersResource = z
  .object({
    projectId: z.string(),
    status: z.enum(PROJECT_STATES),
    /**
     * What the CEO's analysis asks, then what it found unclear; still open
     * without `answer` or `dismissed`.
     */
    questions: z.array(
      z.object({
        question: z.string(),
        kind: z.enum(['question', 'ambiguity']),
        answer: UserText.optional(),
        dismissed: z.literal(true).optional(),
      })
    ),
    /**
     * The Answers section of project.md, as markdown: what a project manager
     * wrote down, or someone by hand. Empty without one.
     */
    notes: z.string(),
  })
  .meta({ id: 'ProjectAnswers' });

export const StaffRequestResource = z
  .object({
    id: z.string(),
    projectId: z.string(),
    positionId: z.string(),
    count: z.number(),
    reason: z.string(),
    /** A worker id, or `ceo`. */
    requestedBy: z.string(),
    /** The worker the new one replaces. */
    replaces: z.string().optional(),
    lead: z.boolean(),
    workstream: z.string().optional(),
    status: z.enum(['proposed', 'approved', 'rejected']),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'StaffRequest' });

export const WorkerResource = z
  .object({
    id: z.string(),
    name: z.string(),
    position: z.string(),
    role: z
      .enum(POSITION_ROLES)
      .describe('Whether it manages its project or works in it'),
    // Where it is in the office: its project, team and workstream
    projectId: z.string().optional().describe('The project it works on'),
    team: z.string().optional().describe('Its team in that project'),
    workstream: z
      .string()
      .optional()
      .describe('The part of the work it takes on in its team'),
    lead: z.boolean().optional().describe('Whether it leads its team'),
    backend: z.string(),
    model: z.string(),
    status: z.string().optional(),
    /**
     * Why it is `waiting`: for a `reply`, for a free turn (`capacity`), or
     * for another `sandbox` of its project.
     */
    waitReason: z.string().nullable(),
  })
  .meta({ id: 'Worker' });

export const TeamMemberResource = WorkerResource.extend({
  earlierIds: z
    .array(z.string())
    .describe('What it was called by id before it left and came back'),
}).meta({ id: 'TeamMember' });

export const HistoryEntryResource = z
  .object({
    seq: z.number(),
    threadId: z.string(),
    /** `user` for what the worker was given, `assistant` for its answers. */
    role: z.string(),
    content: z.string(),
    /** What an answer's turn did, one call each. */
    actions: z.array(z.string()).optional(),
    createdAt: z.string(),
  })
  .meta({ id: 'HistoryEntry' });

/** What the CEO is doing; it is not a hired worker. */
const CeoStateResource = z
  .object({
    name: z.string(),
    backend: z.string(),
    model: z.string(),
    status: z
      .enum(['working', 'waiting', 'idle', 'stopped'])
      .describe('`waiting` is for a free turn slot'),
    queueDepth: z.number().describe('Messages in its queue'),
  })
  .meta({ id: 'CeoState' });

export const SnapshotResource = z
  .object({
    /** The last event the snapshot may be missing nothing before. */
    seq: z.number(),
    projects: z.array(ProjectResource),
    workers: z.array(
      WorkerResource.extend({
        /** Messages still waiting for it. */
        queueDepth: z.number(),
      }).meta({ id: 'SnapshotWorker' })
    ),
    ceo: CeoStateResource.optional().describe(
      'The CEO, which is not one of the workers; left out for a token limited to projects'
    ),
    /** Messages waiting for the CEO and for you. */
    queues: z.object({ ceo: z.number(), user: z.number() }).optional(),
  })
  .meta({ id: 'Snapshot' });

export const QueuedMessageResource = z
  .object({
    id: z.string(),
    type: z.string(),
    sender: z.string(),
    payload: z.unknown(),
    priority: z.number(),
    createdAt: z.string(),
  })
  .meta({ id: 'QueuedMessage' });

export const MessageResource = z
  .object({
    id: z.string(),
    seq: z.number(),
    threadId: z.string(),
    replyTo: z.string().optional(),
    from: z.string(),
    to: z.string(),
    intent: z.string(),
    lane: z.string(),
    subject: z.string(),
    markdown: UserText,
    priority: z.number().optional(),
    projectId: z.string().optional(),
    metadata: Fields.optional(),
    status: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'Message' });

export const ThreadResource = z
  .object({
    threadId: z.string(),
    /** The subject of its first message. */
    subject: z.string(),
    participants: z.array(z.string()),
    messages: z.number(),
    /** Messages that still need their recipient. */
    open: z.number(),
    startedAt: z.string(),
    lastAt: z.string(),
  })
  .meta({ id: 'Thread' });

/** A templated message of a project: a report, escalation or submission. */
export const ReportResource = z
  .object({
    id: z.string(),
    from: z.string(),
    to: z.string(),
    subject: z.string(),
    template: z.string().optional(),
    fields: Fields.optional(),
    markdown: z.string(),
    createdAt: z.string(),
  })
  .meta({ id: 'Report' });

export const InboxItemResource = z
  .object({
    id: z.string(),
    senderId: z.string(),
    senderName: z.string(),
    text: UserText,
    projectId: z.string().optional(),
    fields: Fields.optional(),
    /**
     * What a notice asks the user to do: `connect_provider` (no backend
     * answers), `connect_search` (`web_search` doesn't work), `restart`
     * (saved settings wait for one), `continue_job` (its small job stopped) or
     * `go_on_project` (its project is paused).
     */
    action: z
      .enum([
        'connect_provider',
        'connect_search',
        'restart',
        'continue_job',
        'go_on_project',
      ])
      .optional(),
    createdAt: z.string(),
  })
  .meta({ id: 'InboxItem' });

/** A switch for each. */
const switches = <T extends string>(ids: readonly [T, ...T[]]) =>
  z.object(
    Object.fromEntries(ids.map(id => [id, z.boolean()])) as Record<
      T,
      z.ZodBoolean
    >
  );

/** How you are told of each. */
const choices = <T extends string>(ids: readonly [T, ...T[]]) =>
  z.object(
    Object.fromEntries(
      ids.map(id => [id, z.enum(NOTIFICATION_CHOICES)])
    ) as unknown as Record<T, z.ZodType<NotificationChoice, NotificationChoice>>
  );

export const NotificationsResource = z
  .object({
    /** How you are told of each kind: a popup and a sound, one, or neither. */
    choices: choices(NOTIFICATION_KIND_IDS),
    /** Which are not on `none`; for clients from before 0.9.0. */
    kinds: switches(NOTIFICATION_KIND_IDS),
    /** Which ways any kind uses; for clients from before 0.9.0. */
    ways: switches(NOTIFICATION_WAY_IDS),
    /** The oldest first; one goes when it is dealt with or dismissed. */
    items: z.array(
      z
        .object({
          /** The same for as long as it waits. */
          id: z.string(),
          kind: z.enum(NOTIFICATION_KIND_IDS),
          /** The project and what is asked, not what is in it. */
          text: z.string(),
          projectId: z.string().optional(),
          createdAt: z.string(),
        })
        .meta({ id: 'Notification' })
    ),
  })
  .meta({ id: 'Notifications' });

/** A phone, or another browser, that is told while the web UI is closed. */
export const PhoneResource = z
  .object({
    id: z.string(),
    /** Such as `Chrome on Android`, as the browser itself says. */
    browser: z.string(),
    /** The name of the token it is signed in with. */
    token: z.string(),
    /** Whether its sign-in lasts for as long as it is used. */
    remembered: z.boolean(),
    /** Whether it is the one that asks. */
    current: z.boolean(),
    createdAt: z.string(),
    /** When its sign-in ends, and its notifications with it. */
    expiresAt: z.string(),
  })
  .meta({ id: 'Phone' });

export const ThisPhoneResource = z
  .object({
    /** The office's public key, for `PushManager.subscribe`. */
    publicKey: z.string(),
    /** Set when this browser is told. */
    phone: PhoneResource.optional(),
  })
  .meta({ id: 'ThisPhone' });

export const PhoneTestResource = z
  .object({
    /** Whether its push service took it; the phone may still be off. */
    sent: z.boolean(),
    why: z.string().optional(),
  })
  .meta({ id: 'PhoneTest' });

const positionFields = {
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  role: z.enum(POSITION_ROLES),
  level: z.enum(['builtin', 'user', 'project']),
  version: z.string(),
  file: z.string(),
  warnings: z.array(z.string()),
  /** What the position itself names; without them it follows the CEO. */
  backend: z.string().optional(),
  model: z.string().optional(),
  /** They are kept from before 0.9.0, not named by the template. */
  modelKept: z.literal(true).optional(),
  /** It asks to reach your own network, and you have not allowed that yet. */
  ownNetworkWaits: z.literal(true).optional(),
};

export const PositionResource = z
  .object(positionFields)
  .meta({ id: 'Position' });

export const PositionDetailResource = z
  .object({
    ...positionFields,
    /** The template as read; a form can be built from this schema. */
    config: PositionSchema.meta({ id: 'PositionTemplate' }),
    yaml: z.string(),
  })
  .meta({ id: 'PositionDetail' });

export const InvalidTemplateResource = z
  .object({ file: z.string(), level: z.string(), error: z.string() })
  .meta({ id: 'InvalidTemplate' });

const playbookFields = {
  id: z.string(),
  title: z.string(),
  /** The line a worker's prompt shows, on when to read it. */
  when: z.string(),
  level: z.enum(['builtin', 'user', 'project']),
  version: z.string(),
  file: z.string(),
};

export const PlaybookResource = z
  .object(playbookFields)
  .meta({ id: 'Playbook' });

export const PlaybookDetailResource = z
  .object({
    ...playbookFields,
    /** What `read_playbook` returns, without the frontmatter. */
    body: z.string(),
  })
  .meta({ id: 'PlaybookDetail' });

const notesFields = {
  /** The name of the file, made from its worker's id. */
  id: z.string(),
  /** Whose they are, also when they left; absent when the office no longer knows. */
  worker: z
    .object({ id: z.string(), name: z.string(), position: z.string() })
    .optional(),
  updatedAt: z.string(),
  bytes: z.number(),
};

export const NotesResource = z.object(notesFields).meta({ id: 'Notes' });

export const NotesDetailResource = z
  .object({
    ...notesFields,
    /** Each note under the time it was written. */
    markdown: z.string(),
    /** Only the last notes: there are too many to send. */
    truncated: z.boolean(),
  })
  .meta({ id: 'NotesDetail' });

const LessonRef = z.object({ id: z.string(), text: z.string() });

export const LessonProposalResource = z
  .object({
    id: z.string(),
    /** The project it was learned in. */
    projectId: z.string(),
    position: z.string(),
    text: z.string(),
    /** The task whose review it comes from. */
    taskId: z.string(),
    /** What the review said. */
    review: z.string(),
    /** The lesson it is a changed text of, as it was then. */
    replaces: LessonRef.optional(),
    /** A lesson that says much the same, as it was then. */
    similar: LessonRef.optional(),
    status: z.enum(['proposed', 'approved', 'rejected']),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'LessonProposal' });

const BenchmarkPositionResource = z
  .object({
    position: z.string(),
    model: z.string().optional(),
    /** Whether its template is the one that comes with the office. */
    template: z.enum(['shipped', 'changed']).optional(),
    /** What else of it is not. */
    changes: z.array(z.enum(['playbooks', 'lessons', 'messages'])).optional(),
    /** Those it took part in. */
    rounds: z.number(),
    /** Of one round, as are the tokens and the cost: the median. */
    modelSeconds: z.number(),
    inputTokens: z.number(),
    cachedTokens: z.number(),
    outputTokens: z.number(),
    cost: z.number().optional(),
    /** Of all its rounds together, as is the rest. */
    turns: z.number(),
    /** Those that reached their limit on steps or tokens. */
    turnsCutShort: z.number(),
    toolCalls: z.number(),
    toolCallsFailed: z.number(),
    failedTools: z.array(
      z.object({ tool: z.string(), total: z.number(), failed: z.number() })
    ),
    tasksDone: z.number(),
    tasksSentBack: z.number(),
    tasksBlocked: z.number(),
  })
  .meta({ id: 'BenchmarkPosition' });

const BenchmarkTestResource = z
  .object({
    test: z.enum(BENCHMARK_TESTS),
    /** Of the test: only results of one version compare. */
    version: z.number(),
    /** Whether that is its version now, a newer or older one, or from before there were any. */
    era: z.enum(BENCHMARK_ERAS),
    rounds: z.number(),
    /** Projects completed, of all that ran. */
    completed: z.number(),
    checksPassed: z.number(),
    checksTotal: z.number(),
    /** The checks that didn't pass, and how often. */
    failedChecks: z.array(z.object({ name: z.string(), times: z.number() })),
    /** Of one round, as are the tokens and the cost: the median of its rounds. */
    seconds: z.number(),
    inputTokens: z.number(),
    cachedTokens: z.number(),
    outputTokens: z.number(),
    /** Estimated, in US dollars; absent for a model without a price. */
    cost: z.number().optional(),
    /** Output tokens per second of the model's own time. */
    tokensPerSecond: z.number().optional(),
    toolCalls: z.number(),
    toolCallsFailed: z.number(),
    /** Each round by itself, in order, to see how much they differ. */
    perRound: z.array(
      z.object({
        completed: z.boolean(),
        checksPassed: z.number(),
        checksTotal: z.number(),
        seconds: z.number(),
        cost: z.number().optional(),
        toolCalls: z.number(),
        toolCallsFailed: z.number(),
      })
    ),
    /** Times work was handed back to be done again. */
    sentBack: z.number().optional(),
    /** What the model wrote, for people to judge: the haiku of each round. */
    texts: z.array(z.string()),
    /** By position, in the order they came to work; empty where it wasn't measured. */
    positions: z.array(BenchmarkPositionResource),
    /** Of a swap: what its base run came to in the rounds with the same team. Absent when there are none here. */
    base: z
      .object({
        rounds: z.number(),
        completed: z.number(),
        checksPassed: z.number(),
        checksTotal: z.number(),
        /** Absent when it ran on other hardware: the times don't compare. */
        seconds: z.number().optional(),
        cost: z.number().optional(),
      })
      .optional(),
  })
  .meta({ id: 'BenchmarkTest' });

export const BenchmarkResource = z
  .object({
    id: z.string(),
    /** `own` for a run saved in the office's home, which nobody else sees. */
    source: z.enum(['published', 'own']),
    startedAt: z.string(),
    officeVersion: z.string(),
    /** Of every position, but the one that was swapped; all of them, for someone's own office. */
    model: z.string(),
    /** Set when it had the configuration of someone's own office, not the shipped one. */
    own: z.literal(true).optional(),
    /** Set for a run in which one position had another model than in the result `against`. */
    swap: z
      .object({
        position: z.string(),
        model: z.string(),
        against: z.string(),
      })
      .optional(),
    /** On someone's own hardware, or at a provider. */
    runs: z.enum(['local', 'hosted']),
    server: z.string().optional(),
    hardware: z.string().optional(),
    by: z.string().optional(),
    note: z.string().optional(),
    tests: z.array(BenchmarkTestResource),
  })
  .meta({ id: 'Benchmark' });

export const BenchmarkShareResource = z
  .object({
    id: z.string(),
    fileName: z.string(),
    /** The whole file, as it gets public. */
    content: z.string(),
    /** Positions the user made, which are shared by name. */
    positions: z.array(z.string()),
    /** What a model wrote. */
    texts: z.array(z.string()),
    /** Of a swap: the run it is compared with, when that is not public yet. */
    missingBase: z.string().optional(),
    /** GitHub's page to add the file, which makes the pull request. */
    newFileUrl: z.string(),
    /** For who would rather not make one; unset when the file is too long for it. */
    formUrl: z.string().optional(),
  })
  .meta({ id: 'BenchmarkShare' });

export const BenchmarkRunResource = z
  .object({
    id: z.string(),
    /**
     * `stopped` by someone, or with its machine; `ended` by itself with
     * projects left, and `problem` says why. Both can go on.
     */
    state: z.enum(['running', 'done', 'stopped', 'ended']),
    startedAt: z.string(),
    /** Of every position; unset for the office's own models. */
    model: z.string().optional(),
    /** Of every round. */
    projects: z.number(),
    done: z.number(),
    /** In US dollars, so far and at most. */
    cost: z.number().optional(),
    maxCost: z.number().optional(),
    now: z
      .object({
        test: z.enum(BENCHMARK_TESTS),
        round: z.number(),
        since: z.string(),
      })
      .optional(),
    problem: z.string().optional(),
    /** The last of what it said. */
    lines: z.array(z.string()),
  })
  .meta({ id: 'BenchmarkRun' });

const ComparedSideResource = z.object({
  /** The id of the result. */
  result: z.string(),
  round: z.number(),
  model: z.string(),
});

export const BenchmarkComparisonResource = z
  .object({
    id: z.string(),
    test: z.enum(BENCHMARK_TESTS),
    a: ComparedSideResource,
    b: ComparedSideResource,
    verdict: z.enum(VERDICTS),
    judgedAt: z.string(),
  })
  .meta({ id: 'BenchmarkComparison' });

const WorkFile = z.object({
  path: z.string(),
  kind: z.enum(['text', 'picture']),
  bytes: z.number(),
});

/** Doesn't say what made them. */
export const BenchmarkPairResource = z
  .object({
    id: z.string(),
    test: z.enum(BENCHMARK_TESTS),
    a: z.array(WorkFile),
    b: z.array(WorkFile),
  })
  .meta({ id: 'BenchmarkPair' });

export const BenchmarkWorkFileResource = WorkFile.extend({
  /** The text; of a picture its PNG in base64. */
  content: z.string(),
  /** Only the start of it is shown. */
  cut: z.boolean().optional(),
}).meta({ id: 'BenchmarkWorkFile' });

const ComparedModelResource = z.object({
  model: z.string(),
  better: z.number(),
  equal: z.number(),
  worse: z.number(),
  /** Times that neither it nor the other was good enough. */
  neither: z.number(),
});

export const BenchmarkVerdictsResource = z
  .object({
    /** Over all tests, the one that was better most often first. */
    models: z.array(ComparedModelResource),
    tests: z.array(
      z.object({
        test: z.enum(BENCHMARK_TESTS),
        judged: z.number(),
        /** Pairs nobody judged yet. */
        left: z.number(),
        models: z.array(ComparedModelResource),
      })
    ),
    /** The newest first. */
    judged: z.array(BenchmarkComparisonResource),
  })
  .meta({ id: 'BenchmarkVerdicts' });

export const BenchmarkPreviewResource = z
  .object({
    what: z.string(),
    /** Of one that goes on. */
    done: z.string().optional(),
    uses: z.string(),
    time: z.string(),
    /** Unset where nothing it uses has a price. */
    cost: z.string().optional(),
    /** In US dollars. */
    maxCost: z.number().optional(),
    /** What to know before it starts. */
    notes: z.array(z.string()),
  })
  .meta({ id: 'BenchmarkPreview' });

const BackupFields = {
  /** The name of its file. */
  name: z.string(),
  madeAt: z.string(),
  bytes: z.number(),
  /** Whether this office made it. */
  own: z.boolean(),
};

/** A backup in the folder for them (ADR-037). */
export const BackupResource = z.object(BackupFields).meta({ id: 'Backup' });

/** A backup that was read whole and is fine, and what is in it. */
export const CheckedBackupResource = z
  .object({
    ...BackupFields,
    /** The version of the office that made it. */
    office: z.string(),
    /** Whether this version of the office can open it. */
    usable: z.boolean(),
    /** How many files are in it beside the database. */
    files: z.number(),
    /** The keys that aren't in it, to enter again after restoring it. */
    keys: z.array(z.string()),
    /** Where the projects were: their folders aren't in it. */
    projects: z.array(
      z.object({ name: z.string().optional(), folder: z.string() })
    ),
  })
  .meta({ id: 'CheckedBackup' });

export const MadeBackupResource = CheckedBackupResource.extend({
  /** The older ones that were not to be kept any more. */
  removed: z.array(z.string()),
}).meta({ id: 'MadeBackup' });

export const MemoryFactResource = z
  .object({
    id: z.string(),
    text: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'MemoryFact' });

/** A fact the office drafted: no agent gets it before you approve it. */
export const MemoryProposalResource = z
  .object({
    id: z.string(),
    text: z.string(),
    /** Your own words that it comes from. */
    said: z.string(),
    /** Where you typed them; that project may be gone. */
    projectId: z.string(),
    createdAt: z.string(),
  })
  .meta({ id: 'MemoryProposal' });

export const LessonResource = z
  .object({
    /** Made from its text, so an edited lesson has another. */
    id: z.string(),
    /** The position whose workers get it. */
    position: z.string(),
    text: z.string(),
    /** Where it comes from, such as the date it was added. */
    source: z.string().optional(),
    /** `user` for the office's own, which every project gets. */
    level: z.enum(['user', 'project']),
    file: z.string(),
    /** False for one that is past the limit of its position. */
    used: z.boolean(),
  })
  .meta({ id: 'Lesson' });

export const MissingPlaybooksResource = z
  .object({
    position: z.string(),
    file: z.string(),
    playbooks: z.array(z.string()),
  })
  .meta({ id: 'MissingPlaybooks' });

const messageTemplateFields = {
  id: z.string(),
  /** `user` when your copy is used in place of the shipped one. */
  level: z.enum(['builtin', 'user']),
  file: z.string(),
  /** What a sender gives: the required fields, then any the template adds. */
  fields: z.array(z.string()),
  /** Fields every version of this template must show. */
  required: z.array(z.string()),
  /** What the office fills in besides. */
  context: z.array(z.string()),
};

export const MessageTemplateResource = z
  .object(messageTemplateFields)
  .meta({ id: 'MessageTemplate' });

export const MessageTemplateDetailResource = z
  .object({
    ...messageTemplateFields,
    /** The file in use, frontmatter included. */
    source: z.string(),
    /** The shipped version. */
    builtin: z.string(),
  })
  .meta({ id: 'MessageTemplateDetail' });

export const InvalidMessageTemplateResource = z
  .object({ file: z.string(), error: z.string() })
  .meta({ id: 'InvalidMessageTemplate' });

/** Never holds the key itself. */
export const BackendResource = z
  .object({
    id: z.string(),
    type: z.enum([
      'ollama',
      'openai',
      'anthropic',
      'openai-compatible',
      'fake',
    ]),
    script: z.string().optional(),
    record: z.string().optional(),
    url: z.string().optional(),
    api_key_env: z.string().optional(),
    priority: z.number().optional(),
    timeout: z.number().optional(),
    limits: z
      .object({
        max_concurrent: z.number().optional(),
        rpm: z.number().optional(),
        tpm: z.number().optional(),
        max_tokens_per_call: z.number().optional(),
      })
      .optional(),
    pricing: z
      .record(
        z.string(),
        z.object({
          input_per_mtok: z.number(),
          output_per_mtok: z.number(),
          cache_read_per_mtok: z.number().optional(),
          cache_write_per_mtok: z.number().optional(),
          /** For requests with more input than `over_tokens`. */
          long_prompt: z
            .object({
              over_tokens: z.number(),
              input_per_mtok: z.number(),
              output_per_mtok: z.number(),
              cache_read_per_mtok: z.number().optional(),
              cache_write_per_mtok: z.number().optional(),
            })
            .optional(),
        })
      )
      .optional(),
    /** The models that can see images; `*` for all. */
    vision_models: z.array(z.string()).optional(),
    /** The models marked private: their provider says it keeps no text; `*` for all. */
    private_models: z.array(z.string()).optional(),
    /** Whether its address is on this computer or network. */
    local: z.boolean(),
    has_api_key: z.boolean(),
    /** `secret`: kept in secrets.yaml, readable by the office's user alone. */
    api_key_source: z.enum(['env', 'secret', 'literal', 'none']),
    literal_api_key_stored: z.boolean(),
  })
  .meta({ id: 'Backend' });

export const ModelResource = z
  .object({
    id: z.string(),
    name: z.string(),
    provider: z.string(),
    description: z.string().optional(),
    contextWindow: z.number().optional(),
    capabilities: z.array(z.string()).optional(),
    /** What the provider says, where it does: whether it keeps no text. */
    private: z.boolean().optional(),
  })
  .meta({ id: 'Model' });

export const ProviderResource = z
  .object({
    id: z.string(),
    name: z.string(),
    /** One line on what it is. */
    description: z.string(),
    /** The backend type it sets up. */
    type: z.enum(['anthropic', 'openai', 'ollama', 'openai-compatible']),
    /** `hosted` needs an API key; `local` is a server you run, found by its address. */
    kind: z.enum(['hosted', 'local']),
    /** The environment variable its own tools read the key from. */
    env: z.string().optional(),
    /** Whether that variable is set where the daemon runs. */
    env_set: z.boolean(),
    /** Where to create a key. */
    keys_url: z.string().optional(),
    /** The address it listens on by default; without one, give it. */
    url: z.string().optional(),
    /** Models known to work well, best first, with their prices. */
    models: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        pricing: z
          .object({ input_per_mtok: z.number(), output_per_mtok: z.number() })
          .optional(),
      })
    ),
    /** Its backends already set up. */
    backends: z.array(z.string()),
  })
  .meta({ id: 'Provider' });

export const WebSearchResource = z
  .object({
    /** The service in use; null when `web_search` is off. */
    service: z.enum(SEARCH_SERVICE_IDS).nullable(),
    /** Where its key is; the key itself is never shown. */
    key_source: z.enum(['env', 'secret', 'none']),
    /** The variable the key comes from, if it does. */
    key_env: z.string().optional(),
    services: z.array(
      z.object({
        id: z.enum(SEARCH_SERVICE_IDS),
        name: z.string(),
        /** The environment variable its own tools read the key from. */
        env: z.string(),
        /** Whether that variable is set where the daemon runs. */
        env_set: z.boolean(),
        /** Whether secrets.yaml has a key for it. */
        key_stored: z.boolean(),
        /** Where to create a key. */
        keys_url: z.string(),
      })
    ),
  })
  .meta({ id: 'WebSearch' });

export const BackendTestResource = z
  .object({
    ok: z.boolean(),
    latencyMs: z.number(),
    modelCount: z.number().optional(),
    error: z.string().optional(),
  })
  .meta({ id: 'BackendTest' });

export const BackendCreditResource = z
  .object({
    state: z
      .enum(['told', 'unread', 'other_key', 'not_told'])
      .describe(
        '`told`: with the amounts; `unread`: the provider tells, but it was never read; `other_key`: not with this key; `not_told`: not at all'
      ),
    amounts: z
      .array(
        z.object({
          amount: z.number(),
          /** `USD`, or what else the provider counts in. */
          unit: z.string(),
          /** Which credit it is, where there is more than one. */
          note: z.string().optional(),
        })
      )
      .optional(),
    /** When the amounts were read. */
    read_at: z.string().optional(),
    problem: z.string().optional().describe('Why the last reading failed'),
    why: z.string().optional().describe('Why it is not told'),
    other_key: z
      .string()
      .optional()
      .describe('What another key would tell, and what else it could do'),
    links: z.array(z.object({ text: z.string(), url: z.string() })).optional(),
    next_seconds: z
      .number()
      .optional()
      .describe('When to ask again; without it, nothing will change'),
  })
  .meta({ id: 'BackendCredit' });

const totals = {
  calls: z
    .number()
    .describe(
      'Model calls: one agent loop each, which may make several requests'
    ),
  requests: z
    .number()
    .describe('Requests sent to the model: the steps of those calls'),
  inputTokens: z.number(),
  outputTokens: z.number(),
  cachedTokens: z.number(),
  cost: z.number(),
};

export const UsageResource = z
  .object({
    totals: z.object(totals),
    groups: z.array(
      z.object({
        ...totals,
        backend: z.string(),
        model: z.string(),
        projectId: z.string().optional(),
      })
    ),
    budget: z
      .object({
        limit: z.object({
          tokens: z.number().optional(),
          cost: z.number().optional(),
          workerTokens: z.number().optional(),
        }),
        spent: z.array(
          z.object({
            scope: z.string(),
            limit: z.number(),
            used: z.number(),
            workerId: z.string().optional(),
          })
        ),
      })
      .optional(),
  })
  .meta({ id: 'Usage' });

const ProjectResultResource = z
  .object({
    id: z.string(),
    name: z.string(),
    /** The last recorded completion, if known. */
    completedAt: z.string().nullable(),
    /** Milliseconds from creation to completion, or null if not known. */
    elapsedMs: z.number().nullable(),
    /** Milliseconds in which at least one agent had a turn. */
    activeMs: z.number(),
    totals: z.object({
      ...totals,
      /** Estimated US dollars for priced calls only. */
      cost: z.number(),
    }),
    models: z.array(
      z.object({
        backend: z.string(),
        model: z.string(),
        /** Number of calls whose cost is not known. */
        unpricedCalls: z.number(),
      })
    ),
  })
  .meta({ id: 'ProjectResult' });

export const ProjectResultsResource = z
  .object({ items: z.array(ProjectResultResource) })
  .meta({ id: 'ProjectResults' });

export const EventResource = z
  .object({
    seq: z.number(),
    ts: z.string(),
    type: z.enum(EVENT_TYPES),
    actor: z.string(),
    project_id: z.string().optional(),
    worker_id: z.string().optional(),
    data: z.unknown(),
  })
  .meta({ id: 'Event' });

/** An event as the audit log holds it. */
export const LogEntryResource = z
  .object({
    seq: z.number(),
    ts: z.string(),
    type: z.enum(EVENT_TYPES),
    actor: z.string(),
    projectId: z.string().optional(),
    workerId: z.string().optional(),
    data: z.unknown(),
    prevHash: z.string(),
    hash: z.string(),
  })
  .meta({ id: 'LogEntry' });

export const VerifyResource = z
  .object({
    ok: z.boolean(),
    /** Events verified. */
    count: z.number(),
    /** The hash of the last one, if the chain is intact. */
    head: z.string().optional(),
    /** The first event that doesn't match the chain, and why. */
    seq: z.number().optional(),
    reason: z.string().optional(),
  })
  .meta({ id: 'VerifyResult' });

export const DiagnosisResource = z
  .object({
    checks: z.array(
      z
        .object({
          name: z.string(),
          status: z.enum(CHECK_STATUSES),
          message: z.string(),
        })
        .meta({ id: 'Check' })
    ),
  })
  .meta({ id: 'Diagnosis' });

export const LogsResource = z
  .object({
    lines: z.array(z.string()),
    /** Pass it as `after` to read what came next. */
    cursor: z.string(),
  })
  .meta({ id: 'Logs' });

export const OfficeStatusResource = z
  .object({
    isActive: z.boolean(),
    currentProjectId: z.string().nullable(),
    managedTeamsCount: z.number(),
    activeWorkersCount: z.number(),
    isGenerating: z.boolean(),
    scheduler: z.object({
      maxParallelTurns: z.number().nullable(),
      running: z.array(z.string()),
      /** Those of them that wait for a sandbox or a slot, and hold no slot. */
      standing: z.array(z.string()),
      waiting: z.array(z.string()),
      backends: z.record(z.string(), z.number()),
      faults: z.array(
        z.object({
          backend: z.string(),
          model: z.string().optional(),
          failure: z.object({
            kind: z.string(),
            reason: z.string(),
            message: z.string(),
            status: z.number().optional(),
            retryAfterMs: z.number().optional(),
          }),
          since: z.string(),
          resumedAt: z.string().optional(),
        })
      ),
      /** Can't be reached: their agents wait, and go on by themselves. */
      unreachable: z.array(
        z.object({
          backend: z.string(),
          since: z.string(),
          error: z.string(),
        })
      ),
      queuedProjects: z.array(z.string()),
    }),
    /** The sandboxes on this PC, and what waits for room. */
    sandboxes: z.object({
      running: z.number(),
      waiting: z.number(),
      maxSandboxes: z.number().nullable(),
      /** In MB, less what those that just started may take; null if unknown. */
      freeMemoryMb: z.number().nullable(),
      /** What has to be free for another one to start; 0 if that is off. */
      neededMemoryMb: z.number(),
      /** What those that wait are short of. */
      lacks: z.enum(['number', 'memory']).nullable(),
    }),
    ceo: CeoStateResource,
  })
  .meta({ id: 'OfficeStatus' });

export const ExecutionStatusResource = z
  .object({
    configured: z.enum(['auto', 'docker', 'podman', 'bwrap', 'disabled']),
    runner: z.enum(['docker', 'podman', 'bwrap']).optional(),
    available: z.boolean(),
    version: z.string().optional(),
    reason: z.string().optional(),
  })
  .meta({ id: 'ExecutionStatus' });

/** Never holds the token or its hash. */
export const TokenResource = z
  .object({
    id: z.string(),
    name: z.string(),
    scopes: z.array(z.enum(SCOPES)),
    projects: z.array(z.string()).optional(),
    bootstrap: z.boolean(),
    createdAt: z.string(),
    lastUsedAt: z.string().optional(),
    expiresAt: z.string().optional(),
    revokedAt: z.string().optional(),
  })
  .meta({ id: 'Token' });

const FolderProject = z.object({ id: z.string(), name: z.string().optional() });

/** A folder within the workspace roots, and those in it. */
export const FolderResource = z
  .object({
    path: z.string(),
    /** The one above, where that may be looked at too. */
    parent: z.string().nullable(),
    /** The workspace roots, to start from. */
    roots: z.array(z.string()),
    /** Without files, and without those that start with a dot. */
    folders: z.array(
      z.object({
        name: z.string(),
        path: z.string(),
        project: FolderProject.optional(),
      })
    ),
    /** There are more than are listed. */
    truncated: z.boolean(),
    /** Why no project can have this folder; not there when one can. */
    refused: z.string().optional(),
    /** The project that has it already. */
    project: FolderProject.optional(),
    /** The project whose `.ai-office` it holds, by what that says itself. */
    holds: z.string().optional(),
    /** Whether it is a git repository. */
    git: z.boolean(),
    /** Whether its drive ignores case; not there when that can't be told. */
    caseInsensitive: z.boolean().optional(),
  })
  .meta({ id: 'Folder' });

/** A browser that is signed in. */
export const BrowserSessionResource = z
  .object({
    id: z.string(),
    /** Such as `Firefox on Windows`, as the browser itself says. */
    browser: z.string(),
    /** The name of the token it stands for, and ends with. */
    token: z.string(),
    tokenId: z.string(),
    remembered: z.boolean(),
    /** Whether it is on the office's own computer, and may open files there. */
    onComputer: z.boolean(),
    /** Whether it is the one that asks. */
    current: z.boolean(),
    createdAt: z.string(),
    lastUsedAt: z.string(),
    expiresAt: z.string(),
  })
  .meta({ id: 'BrowserSession' });

export const HiddenFilesResource = z
  .object({
    files: z.array(
      z.object({
        /** The link that led to it, and what the name of the link matched. */
        link: z.string(),
        pattern: z.string(),
        /** The file or folder that stays hidden, relative to the project. */
        target: z.string(),
      })
    ),
  })
  .meta({ id: 'HiddenFiles' });

/** A photo or file the user sent, or uploaded to send. */
export const AttachmentResource = z
  .object({
    id: z.string(),
    name: z.string(),
    type: z.string(),
    bytes: z.number(),
    width: z.number().optional(),
    height: z.number().optional(),
    /** Where it is in the project's folder, once it was sent. */
    path: z.string().optional(),
    /** The office keeps a smaller copy of it, for models. */
    smaller: z.boolean().optional(),
    createdAt: z.string(),
  })
  .meta({ id: 'Attachment' });

export const Success = z
  .object({ success: z.literal(true) })
  .meta({ id: 'Success' });

/** `config.yaml` as saved; the sandbox's environment values are hidden. */
export const SettingsResource = z
  .object({
    settings: GlobalConfigSchema,
    restart: z.object({
      /** Saved settings that wait for a restart. */
      needed: z.boolean(),
      keys: z.array(z.string()),
    }),
    /** Settings that apply only after a restart. */
    restartOnly: z.array(z.string()),
    /** Settings only `config.yaml` can change, e.g. `execution.env`. */
    fileOnly: z.array(z.string()),
    /** Models in `~/.ai-office/models/`, to choose as `embedding_model`. */
    localModels: z.array(z.string()),
    /** Set while new `server` settings are on trial. */
    serverTrial: z
      .object({
        /** The settings before come back then, unless a client keeps these. */
        until: z.string(),
      })
      .optional(),
  })
  .meta({ id: 'Settings' });

/** The names new workers get, in this order. */
export const NamesResource = z
  .object({ names: z.array(z.string()) })
  .meta({ id: 'WorkerNames' });

/** What the CEO calls; saved in `ceo.yaml`. */
export const CeoModelResource = z
  .object({ name: z.string(), backend: z.string(), model: z.string() })
  .meta({ id: 'CeoModel' });
