/**
 * Calls of tools that ask (ADR-033). The office keeps each one, shows the
 * user all of it, and sends exactly that once they allow it. A call is sent
 * at most once: what may have arrived is never tried again.
 */
import {
  CONNECTION_SERVICES,
  MAX_OPEN_CALLS,
  visibleJson,
  type ConnectionCall,
  type ConnectionCallService,
  type ConnectionCallState,
  type QuestionValue,
} from '@svanschooten/ai-office-core/connections';
import {
  ConflictError,
  NotFoundError,
  UpstreamError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import {
  canonicalJson,
  type EventDataMap,
  type EventSink,
} from '@svanschooten/ai-office-core/events';
import { wrapExternal } from '@svanschooten/ai-office-core/external-content';
import { newId, shortId } from '@svanschooten/ai-office-core/ids';
import {
  ENDED_PROJECT_STATES,
  type ProjectState,
} from '@svanschooten/ai-office-core/lifecycle';
import { Logger } from '@svanschooten/ai-office-core/logger';
import type { Message } from '@svanschooten/ai-office-core/message';
import type {
  CallRecord,
  ConnectionCallRepository,
} from '../store/repositories/connection-calls';
import type {
  ConnectionRecord,
  ConnectionRepository,
} from '../store/repositories/connections';
import { toTool } from './connection-tool';
import type {
  CallResult,
  Connections,
  ConnectionUser,
  OfferedTool,
  OfficeAnswer,
} from './connections';
import type { UserNotice } from './user-notices';

/** More than a person reads through; nothing this large is asked. */
const MAX_ARGUMENTS = 50_000;

/** A worker, as far as a call of it needs one. */
export interface CallingWorker {
  name: string;
  position: string;
  projectId: string | undefined;
  terminated: boolean;
}

/** What the calls need of the office besides the connections. */
export interface CallDeps {
  store: ConnectionCallRepository;
  worker: (id: string) => Promise<CallingWorker | undefined>;
  project: (
    id: string
  ) => { name?: string | undefined; status: ProjectState } | undefined;
  /** A message that wakes a worker. */
  tell: (message: Message) => Promise<void>;
  /** A question reached the user's inbox. */
  asked: (message: Message) => void;
  /** The questions in the user's inbox that are still open. */
  questions: () => Promise<Message[]>;
  /** Close the question of a call. */
  answered: (callId: string) => Promise<void>;
  notify: (notice: UserNotice) => Promise<void>;
}

/** Text of a server or a model, fit for a line of the office's own. */
const plain = (text: string): string =>
  text.replace(/[\s`\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();

/** A code block that nothing in `text` can close. */
function fenced(text: string): string {
  const longest = Math.max(
    2,
    ...Array.from(text.matchAll(/`+/g), m => m[0].length)
  );
  const fence = '`'.repeat(longest + 1);
  return `${fence}json\n${text}\n${fence}`;
}

const nameOf = ({
  connection,
  tool,
}: Pick<CallRecord, 'connection' | 'tool'>) => `${connection}/${plain(tool)}`;

/** Which call a message to its worker is about. */
const whichCall = (call: CallRecord): string => {
  const sent = call.arguments;
  const shown = sent.length <= 300 ? sent : `${sent.slice(0, 300)}…`;
  return `your call of ${nameOf(call)} with ${wrapExternal(shown, 'worker')}`;
};

export class ConnectionCalls implements ConnectionCallService {
  constructor(
    private readonly deps: CallDeps & {
      connections: ConnectionRepository;
      events: EventSink;
    },
    private readonly office: Connections
  ) {}

  private get store() {
    return this.deps.store;
  }

  /** Keep a call and ask the user; nothing is sent. */
  async ask(
    user: ConnectionUser,
    { connection, definition }: OfferedTool,
    args: Record<string, unknown>
  ): Promise<OfficeAnswer> {
    const sent = canonicalJson(args);
    if (sent.length > MAX_ARGUMENTS) {
      return {
        message: `Nothing was sent: the user has to see all of this call before it goes, and it is too large for that. Send less at a time.`,
      };
    }
    const worker = await this.deps.worker(user.workerId);
    const at = new Date().toISOString();
    const call: CallRecord = {
      id: newId(),
      projectId: user.projectId!,
      workerId: user.workerId,
      workerName: worker?.name ?? user.workerId,
      taskId: user.taskId,
      connection,
      tool: definition.name,
      version: toTool({
        name: definition.name,
        offered: definition,
        enabled: true,
      }).version,
      arguments: sent,
      state: 'waiting',
      createdAt: at,
      updatedAt: at,
    };
    const question = await this.questionOf(call);
    const { outcome } = await this.store.open(call, MAX_OPEN_CALLS, question);
    if (outcome === 'twice') {
      return {
        message:
          "Nothing was sent: you asked for this exact call already, and the user hasn't answered yet. Don't call it again; the outcome comes to you as a message.",
      };
    }
    if (outcome === 'full') {
      return {
        message: `Nothing was sent: ${MAX_OPEN_CALLS} of your calls wait for the user already. Wait for their outcomes before you ask for more.`,
      };
    }
    this.deps.asked(question);
    await this.record(call, 'waits', `worker:${call.workerId}`);
    return {
      message:
        "Nothing was sent yet: the user has to allow this call, and has been asked. Don't call it again; the outcome comes to you as a message, so end your turn or go on with other work.",
    };
  }

  async waitingTasks(workerId: string): Promise<(string | undefined)[]> {
    return (await this.store.unsettled())
      .filter(call => call.workerId === workerId)
      .map(call => call.taskId);
  }

  async list(): Promise<ConnectionCall[]> {
    const calls = await this.store.unsettled();
    return Promise.all(calls.map(call => this.shown(call)));
  }

  async get(id: string): Promise<ConnectionCall> {
    return this.shown(await this.found(id));
  }

  async allow(
    id: string,
    { remember }: { remember?: boolean | undefined }
  ): Promise<ConnectionCall> {
    const call = await this.waiting(id);
    const { record, definition } = await this.sendable(call);
    // The one that gets this is the only one that sends it
    if (!(await this.store.move(id, 'waiting', 'sending'))) {
      throw new ConflictError('This call was answered already');
    }
    await this.record(call, 'allowed', 'user', remember);
    let began = false;
    let result: CallResult;
    try {
      result = await this.office.send(
        record,
        definition,
        JSON.parse(call.arguments) as Record<string, unknown>,
        call,
        undefined,
        () => {
          began = true;
        }
      );
    } catch (error) {
      if (!began) {
        await this.store.move(id, 'sending', 'waiting');
        throw new UpstreamError(
          `Nothing was sent: ${errorMessage(error)}. The call still waits.`
        );
      }
      await this.lost(call, 'the connection broke after sending began');
      return this.get(id);
    }
    await this.settle(call, result.ok ? 'sent' : 'failed');
    await this.tell(
      call,
      `The user allowed ${whichCall(call)}, and the office sent it. ${result.ok ? 'The service answered:' : 'The service says that it failed:'}\n\n${wrapExternal(result.text || '(no result)', 'connection', call.connection)}`
    );
    // Last: the worker hears of its call also when this fails
    if (remember === true) await this.remember(call, true);
    return this.get(id);
  }

  async refuse(
    id: string,
    {
      why,
      remember,
    }: { why?: string | undefined; remember?: boolean | undefined }
  ): Promise<ConnectionCall> {
    const call = await this.waiting(id);
    if (!(await this.store.move(id, 'waiting', 'refused', why))) {
      throw new ConflictError('This call was answered already');
    }
    await this.deps.answered(id);
    if (remember === true) await this.remember(call, false);
    await this.record(call, 'refused', 'user', remember);
    await this.tell(
      call,
      [
        `The user refused ${whichCall(call)}. Nothing was sent.`,
        ...(why === undefined ? [] : [`The user says: ${why}`]),
        ...(remember === true
          ? ['The tool is off from now on: go on without it.']
          : []),
      ].join('\n\n')
    );
    return this.get(id);
  }

  async answer(
    _id: string,
    _answer: { yes: boolean; values?: Record<string, QuestionValue> | undefined }
  ): Promise<ConnectionCall> {
    throw new ConflictError('The service asks nothing now');
  }

  /** Close the waiting calls that can't be sent any more. */
  async close(
    which: (call: CallRecord) => boolean,
    why: string,
    tellWorker = true
  ): Promise<void> {
    for (const call of await this.store.unsettled()) {
      if (call.state !== 'waiting' || !which(call)) continue;
      await this.drop(call, why, tellWorker);
    }
  }

  /** Before the office takes calls: one that was on its way may have arrived. */
  async recover(): Promise<void> {
    for (const call of await this.store.unsettled()) {
      if (call.state === 'sending') {
        await this.lost(call, 'the office stopped while it was being sent');
      }
    }
  }

  /** Once projects are loaded: close what can't be sent any more. */
  async tidy(): Promise<void> {
    for (const call of await this.store.unsettled()) {
      const gone = await this.gone(call);
      if (gone !== undefined) {
        await this.drop(call, gone, false);
      }
    }
    await this.sweep();
  }

  /** Close the questions whose call is settled, or gone with its project. */
  async sweep(): Promise<void> {
    for (const { id } of await this.deps.questions()) {
      const state = (await this.store.get(id))?.state;
      if (state !== 'waiting' && state !== 'sending') {
        await this.deps.answered(id);
      }
    }
  }

  private async found(id: string): Promise<CallRecord> {
    const call = await this.store.get(id);
    if (call === undefined) throw new NotFoundError('Connection call', id);
    return call;
  }

  private async waiting(id: string): Promise<CallRecord> {
    const call = await this.found(id);
    if (call.state !== 'waiting') {
      throw new ConflictError(
        `Nothing was sent now: this call is ${call.state}${call.note === undefined ? '' : ` (${call.note})`}`
      );
    }
    return call;
  }

  /** Why its project or worker can't have it sent any more, if so. */
  private async gone(call: CallRecord): Promise<string | undefined> {
    const project = this.deps.project(call.projectId);
    if (
      project === undefined ||
      ENDED_PROJECT_STATES.includes(project.status)
    ) {
      return 'the project has ended';
    }
    const worker = await this.deps.worker(call.workerId);
    return worker === undefined ||
      worker.terminated ||
      worker.projectId !== call.projectId
      ? 'its worker is gone'
      : undefined;
  }

  /** The tool as it may be called now; closes the call when it may not. */
  private async sendable(call: CallRecord) {
    let why = await this.gone(call);
    let record: ConnectionRecord | undefined;
    if (why === undefined) {
      record = await this.deps.connections.get(call.connection);
      why = await this.withheld(call, record);
    }
    if (why === undefined && record !== undefined) {
      try {
        await this.office.freshen(record);
      } catch (error) {
        throw new UpstreamError(
          `Nothing was sent: ${errorMessage(error)}. The call still waits.`
        );
      }
      const tool = (await this.deps.connections.tools(call.connection)).find(
        t => t.name === call.tool
      );
      const now = tool === undefined ? undefined : toTool(tool);
      if (now?.state === 'on' && now.version === call.version) {
        return { record, definition: tool!.agreed! };
      }
      why =
        now?.state === 'off'
          ? 'the tool is off now'
          : 'the tool changed since the worker asked';
    }
    await this.drop(call, why!, true);
    throw new ConflictError(`Nothing was sent: ${why}.`);
  }

  private async withheld(
    call: CallRecord,
    record: ConnectionRecord | undefined
  ): Promise<string | undefined> {
    if (record === undefined) return 'the connection was removed';
    const position = (await this.deps.worker(call.workerId))!.position;
    const grants = await this.deps.connections.grants(call.projectId);
    const has = grants.some(
      g =>
        g.connection === call.connection &&
        (g.positions === undefined || g.positions.includes(position))
    );
    return has ? undefined : 'the project no longer has it for this worker';
  }

  private async drop(
    call: CallRecord,
    why: string,
    tellWorker: boolean
  ): Promise<void> {
    if (!(await this.store.move(call.id, 'waiting', 'closed', why))) return;
    await this.deps.answered(call.id);
    await this.record(call, 'closed', 'system');
    if (tellWorker) {
      await this.tell(call, `Nothing was sent for ${whichCall(call)}: ${why}.`);
    }
  }

  private async lost(call: CallRecord, why: string): Promise<void> {
    await this.settle(call, 'unknown', why);
    await this.deps.notify({
      notify: {
        kind: 'problems',
        text: `A call to ${call.connection} may or may not have been done`,
      },
      subject: `A call to ${nameOf(call)} may or may not have been done`,
      markdown: `You allowed a call of \`${nameOf(call)}\` by ${plain(call.workerName)}, and ${why}. It may have been done. It is not tried again: look at the service. \`ai-office connection call ${call.id}\` shows what was sent.`,
      projectId: call.projectId,
    });
    await this.tell(
      call,
      `No answer came for ${whichCall(call)}: ${why}. It may or may not have been done, and it is not tried again. Check at the service before you ask for it again.`
    );
  }

  private async settle(
    call: CallRecord,
    state: Extract<ConnectionCallState, 'sent' | 'failed' | 'unknown'>,
    why?: string
  ): Promise<void> {
    await this.store.move(call.id, 'sending', state, why);
    await this.deps.answered(call.id);
    await this.record(call, state, 'system');
  }

  /** The user's answer for this tool from now on, if it is still that tool. */
  private async remember(call: CallRecord, allow: boolean): Promise<void> {
    const tool = (await this.office.get(call.connection)).tools.find(
      t => t.name === call.tool
    );
    if (tool === undefined) return;
    // What changed meanwhile was not what the user answered for
    if (allow && (tool.state !== 'on' || tool.version !== call.version)) return;
    await this.office.setTools(call.connection, [
      allow
        ? { name: call.tool, on: true, ask: false }
        : { name: call.tool, on: false },
    ]);
  }

  private async tell(call: CallRecord, markdown: string): Promise<void> {
    try {
      await this.deps.tell({
        id: newId(),
        from: 'ceo',
        to: `worker:${call.workerId}`,
        intent: 'response',
        subject: `Your call ${shortId(call.id)} of ${nameOf(call)}`,
        markdown,
        projectId: call.projectId,
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      // Gone meanwhile; the call is settled either way
      Logger.warn('Could not tell a worker about its call', {
        callId: call.id,
        error: errorMessage(error),
      });
    }
  }

  private async record(
    call: CallRecord,
    what: EventDataMap['connection.call']['what'],
    actor: string,
    remember?: boolean
  ): Promise<void> {
    await this.deps.events.emit({
      type: 'connection.call',
      actor,
      projectId: call.projectId,
      workerId: call.workerId,
      data: {
        callId: call.id,
        connection: call.connection,
        tool: call.tool,
        what,
        ...(remember === true ? { remember } : {}),
      },
    });
  }

  private async shown(call: CallRecord): Promise<ConnectionCall> {
    const { taskId: _, arguments: sent, ...rest } = call;
    const record = await this.deps.connections.get(call.connection);
    return {
      ...rest,
      projectName: this.deps.project(call.projectId)?.name,
      url: record?.url,
      arguments: JSON.parse(sent) as Record<string, unknown>,
    };
  }

  /** What the user reads: all that will be sent, in the office's frame. */
  private async questionOf(call: CallRecord): Promise<Message> {
    const record = await this.deps.connections.get(call.connection);
    const project = this.deps.project(call.projectId);
    const service = Object.entries(CONNECTION_SERVICES).find(
      ([, s]) =>
        record !== undefined &&
        new URL(s.url).origin === new URL(record.url).origin
    )?.[1].name;
    return {
      id: call.id,
      from: `worker:${call.workerId}`,
      to: 'user',
      intent: 'request',
      subject: `A call to ${nameOf(call)} waits for you`,
      markdown: [
        `${plain(call.workerName)} wants to use a tool that asks you first. Nothing has been sent.`,
        [
          `- Service: ${service === undefined ? '' : `${service}, `}connection \`${call.connection}\` at ${plain(record?.url ?? '')}`,
          `- Tool: \`${plain(call.tool)}\``,
          `- Worker: ${plain(call.workerName)} (${call.workerId})`,
          `- Project: ${plain(project?.name ?? call.projectId)} (${call.projectId})`,
        ].join('\n'),
        'All that will be sent:',
        fenced(visibleJson(JSON.parse(call.arguments))),
        `Allow this call with \`ai-office connection approve ${call.id}\`, or refuse it with \`ai-office connection refuse ${call.id} "why"\`.`,
        'With `--remember` your answer counts for this tool from now on. Allowed: later calls go out without asking, unseen, in every project with this connection. Refused: the tool is turned off.',
      ].join('\n\n'),
      projectId: call.projectId,
      createdAt: call.createdAt,
      metadata: {
        connectionCall: call.id,
        workerName: call.workerName,
        projectId: call.projectId,
      },
    };
  }
}
