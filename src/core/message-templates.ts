/**
 * Message templates (ticket 045): named Mustache markdown for the messages
 * the office and its agents send. A template can be overridden for the
 * office and, per position, in the position's `messages` block.
 */

export interface MessageTemplate {
  /** The arguments the sender gives. */
  fields: string[];
  template: string;
}

/** A position's own templates, by name. */
export type MessageTemplateSet = Readonly<
  Record<string, { fields?: string[] | undefined; template: string }>
>;

interface MessageKind {
  /** Fields every template of this name takes and shows. */
  required: readonly string[];
  /** What the office fills in besides. */
  context: readonly string[];
}

export const MESSAGE_KINDS = {
  planning_kickoff: {
    required: [],
    context: ['teamId', 'projectTitle', 'description', 'members'],
  },
  execution_kickoff: { required: [], context: ['projectId', 'members'] },
  status_report: {
    required: ['status', 'done', 'next', 'blockers', 'risks'],
    context: ['name', 'projectId'],
  },
  escalation: {
    required: ['title', 'details'],
    context: ['name', 'projectId'],
  },
  task_submission: {
    required: ['summary'],
    context: ['taskId', 'title', 'definitionOfDone', 'name', 'projectId'],
  },
  project_completed: {
    required: [],
    context: ['projectName', 'projectId', 'summary'],
  },
  budget_warning: {
    required: [],
    context: ['projectName', 'projectId', 'spent', 'option'],
  },
  budget_reached: {
    required: [],
    context: ['projectName', 'projectId', 'spent', 'option'],
  },
  daily_budget: { required: [], context: ['spent', 'until'] },
} as const satisfies Record<string, MessageKind>;

export type MessageName = keyof typeof MESSAGE_KINDS;

export interface MessageRenderer {
  /**
   * Goes up whenever a template changes, so tools built from the fields can
   * be built again.
   */
  readonly revision?: number;
  /**
   * The fields a sender gives: the required ones, then any the template adds.
   * `own` is the sender's position's templates.
   */
  fields(name: MessageName, own?: MessageTemplateSet): string[];
  render(
    name: MessageName,
    view: Record<string, unknown>,
    own?: MessageTemplateSet
  ): string;
}
