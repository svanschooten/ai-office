/** What the doctor says of the projects that stand still. */
import type { Checkpoint } from '@svanschooten/ai-office-core/checkpoints';
import type { Check } from '@svanschooten/ai-office-core/diagnosis';
import { errorMessage } from '@svanschooten/ai-office-core/errors';
import { ENDED_PROJECT_STATES } from '@svanschooten/ai-office-core/lifecycle';
import type { InboxMessage } from '@svanschooten/ai-office-core/message';
import type { Project } from '@svanschooten/ai-office-core/types';
import type { OfficeDatabase } from './store/office-database';

const said = (status: Check['status'], message: string): Check => ({
  name: 'projects standing still',
  status,
  message,
});

/** How many standing projects the doctor names before it counts the rest. */
const SHOWN_STANDING = 5;

/** The states in which a project does nothing until the user does. */
const WAITING: readonly Project['status'][] = [
  'paused',
  'proposed',
  'awaiting_plan_approval',
  'failed',
];

/** A project that stands still, with what gets it going again. */
interface StandingStill {
  name: string;
  /** When it came into this state; the store doesn't always have it. */
  since: string | undefined;
  /** Why it stands still. */
  reason: string;
  /** What to do, in that order. */
  steps: string[];
}

/**
 * What to raise first for a project paused for its budget: the option of the
 * limit that ran out, or all three when the store doesn't say which one.
 */
function budgetToRaise(project: Project, inbox: InboxMessage[]): string {
  const command = `ai-office project budget ${project.id}`;
  // The project row says only that the budget ran out; the notice the office
  // sent at the pause says which limit did, the newest one for the last pause
  const scope = inbox.find(
    item =>
      item.metadata?.['budgetReached'] === true &&
      (item.projectId ?? projectOf(item.from)) === project.id
  )?.metadata?.['budget'];
  if (typeof scope !== 'string') {
    return `Raise its budget first, for the limit that ran out: ${command} --tokens <n>, --cost <dollars> or --worker-tokens <n>`;
  }
  // The rule of that notice in budget-service: worker tokens, cost, or tokens
  const option = scope.startsWith('worker')
    ? '--worker-tokens <n>'
    : scope.endsWith('cost')
      ? '--cost <dollars>'
      : '--tokens <n>';
  return `Raise its budget first: ${command} ${option}`;
}

/** Why a project is paused, and what gets it going again. */
export function paused(
  project: Project,
  inbox: InboxMessage[]
): Pick<StandingStill, 'reason' | 'steps'> {
  const resume = `ai-office project resume ${project.id}`;
  switch (project.pauseReason) {
    // Resuming is refused while a project is over its budget
    case 'budget':
      return {
        reason: 'it used up its budget, and is paused',
        steps: [budgetToRaise(project, inbox), `Then resume it: ${resume}`],
      };
    // Resuming is refused until the replacement is approved, and that resumes it
    case 'project_manager':
      return {
        reason: 'it lost its project manager, and is paused',
        steps: [
          `Approve the replacement the office proposed, which resumes it: ai-office approve staff <request>`,
          'ai-office inbox list shows the request',
        ],
      };
    // Its folder reaches the office's data folder; a move says where it is now
    case 'office_folder':
      return {
        reason: "its folder reaches the office's data folder, and is paused",
        steps: [
          `Move its folder out of there, then say where it is: ai-office project move <folder> ${project.id}`,
          `Then resume it: ${resume}`,
        ],
      };
    case 'recovered_after_crash':
      return {
        reason: 'the office stopped unexpectedly, and it is paused',
        steps: [`Check its work, then resume it: ${resume}`],
      };
    case 'restored':
      return {
        reason: 'the office was restored from a backup, and it is paused',
        steps: [
          `Check its files, which may be newer than the backup, then resume it: ${resume}`,
        ],
      };
    // Resuming is refused while a model of its team may not get its text
    case 'text_rule':
      return {
        reason: 'a model may not get its text, and it is paused',
        steps: [
          `Move that worker to another model: ai-office worker update <name> (or ai-office ceo update), or change the rule: ai-office project text anywhere ${project.id}`,
          `Then resume it: ${resume}`,
        ],
      };
    // No default: a new reason needs words of its own
    case undefined:
      return { reason: 'you paused it', steps: [resume] };
  }
}

/** The project a message is sent in the name of, if it is. */
const projectOf = (from: InboxMessage['from']): string | undefined =>
  from.startsWith('project:') ? from.slice('project:'.length) : undefined;

/**
 * The projects that stand still, the one that has waited longest first. A
 * project is named once, for what it waits for first.
 */
function standingStill(
  projects: Project[],
  checkpoints: Checkpoint[],
  inbox: InboxMessage[],
  /** When each project came into its state. */
  changed: ReadonlyMap<string, string>,
  /** Calls about which the service asks the user something itself. */
  asking: ReadonlySet<string>
): StandingStill[] {
  const byId = new Map(projects.map(project => [project.id, project]));
  const standing = new Map<string, StandingStill>();
  const ongoing = (project: Project | undefined): project is Project =>
    project !== undefined &&
    !(ENDED_PROJECT_STATES as readonly string[]).includes(project.status);
  const add = (
    project: Project,
    since: string | undefined,
    reason: string,
    steps: string[]
  ): void => {
    standing.set(project.id, {
      name: project.name ?? project.id,
      since,
      reason,
      steps,
    });
  };

  // An edit of a project changes `updatedAt` too
  const since = ({ id, updatedAt }: Project) => changed.get(id) ?? updatedAt;

  for (const project of projects) {
    if (!ongoing(project)) continue;
    switch (project.status) {
      case 'paused': {
        const { reason, steps } = paused(project, inbox);
        add(project, since(project), reason, steps);
        break;
      }
      case 'proposed':
        add(project, since(project), 'it waits for your approval of its team', [
          `ai-office approve team ${project.id}`,
        ]);
        break;
      case 'awaiting_plan_approval':
        add(project, since(project), 'it waits for your approval of its plan', [
          `ai-office approve plan ${project.id}`,
        ]);
        break;
      case 'failed':
        add(project, since(project), 'it failed, or you rejected its team', [
          `Have it analyzed again: ai-office project resume ${project.id}`,
        ]);
        break;
    }
  }
  for (const checkpoint of checkpoints) {
    if (standing.has(checkpoint.projectId)) continue;
    const project = byId.get(checkpoint.projectId);
    if (!ongoing(project)) continue;
    add(
      project,
      checkpoint.reachedAt,
      `it waits for you at checkpoint ${checkpoint.id}`,
      [`ai-office checkpoint approve ${checkpoint.id} --project ${project.id}`]
    );
  }
  for (const item of inbox) {
    // The store marks a question for the user as waiting for the user; a
    // project manager that is stuck escalates
    const stuck = item.intent === 'escalation' && item.status === 'pending';
    if (item.status !== 'awaiting_user' && !stuck) continue;
    const id = item.projectId ?? projectOf(item.from);
    const project = id === undefined ? undefined : byId.get(id);
    if (id === undefined || standing.has(id) || !ongoing(project)) continue;
    // A call of a tool is approved or refused; a reply to it is refused
    if (item.metadata?.['connectionCall'] !== undefined) {
      const show = `ai-office connection call ${item.id}`;
      if (asking.has(item.id)) {
        add(project, item.createdAt, 'a service asks you to confirm a call', [
          `See the question, and how to answer it: ${show}`,
        ]);
      } else {
        add(project, item.createdAt, 'it waits for your approval of a call', [
          `See what it sends: ${show}`,
          `Then send it: ai-office connection approve ${item.id}`,
        ]);
      }
      continue;
    }
    add(
      project,
      item.createdAt,
      stuck
        ? 'it is stuck, and asks for your help'
        : 'it waits for your answer to a question',
      [`ai-office inbox reply ${item.id} "<your answer>"`]
    );
  }

  const longestFirst = (a: StandingStill, b: StandingStill): number => {
    // What has waited longest is first; without a moment, last
    if (a.since === undefined) return b.since === undefined ? 0 : 1;
    if (b.since === undefined) return -1;
    if (a.since === b.since) return a.name.localeCompare(b.name);
    return a.since < b.since ? -1 : 1;
  };
  return [...standing.values()].sort(longestFirst);
}

/**
 * The projects that stand still, each with the command that gets it going
 * again: somebody back after a week sees at once why nothing happens. Waiting
 * for the user is normal, so it is never a failure.
 */
export async function checkStandingStill(
  database: OfficeDatabase | undefined
): Promise<Check[]> {
  if (database === undefined) return [];
  let standing: StandingStill[];
  try {
    const projects = await database.projects.list();
    const checkpoints = await database.checkpoints.waiting();
    const inbox = await database.inbox.list('user');
    const calls = await database.connectionCalls.unsettled();
    const changed = new Map<string, string>();
    for (const { id, status } of projects) {
      if (!WAITING.includes(status)) continue;
      const [last] = await database.events.list({
        types: ['project.status_changed'],
        projectId: id,
        latest: true,
        limit: 1,
      });
      if (last !== undefined) changed.set(id, last.ts);
    }
    standing = standingStill(
      projects,
      checkpoints,
      inbox,
      changed,
      new Set(calls.filter(c => c.state === 'asks').map(c => c.id))
    );
  } catch (error) {
    return [said('warn', `Can't be read: ${errorMessage(error)}`)];
  }
  if (standing.length === 0) {
    return [said('ok', 'No project is paused, and none waits for you.')];
  }
  const count = standing.length;
  const shown = standing.slice(0, SHOWN_STANDING);
  const lines = [
    `${count} project${count === 1 ? '' : 's'} stand${count === 1 ? 's' : ''} still`,
    ...shown.map(
      ({ name, since, reason, steps }) =>
        `  ${name.replace(/\s+/g, ' ')}${since === undefined ? '' : ` (since ${since.slice(0, 10)})`}: ${reason}. ${steps.join('. ')}`
    ),
  ];
  if (count > shown.length) lines.push(`  and ${count - shown.length} more`);
  return [said('ok', lines.join('\n'))];
}
