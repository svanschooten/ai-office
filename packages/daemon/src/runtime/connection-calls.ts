/**
 * Calls of tools that ask (ADR-033). The office keeps each one, shows the
 * user all of it, and sends exactly that once they allow it. A call is sent
 * at most once: what may have arrived is never tried again. When the service
 * asks something of its own before it does it, the user answers that too.
 */
import {
  CONNECTION_SERVICES,
  MAX_OPEN_CALLS,
  visibleJson,
  type ConnectionCall,
  type ConnectionCallService,
  type ConnectionCallState,
  type QuestionValue,
  type ServiceQuestion,
} from '@svanschooten/ai-office-core/connections';
import {
  ConflictError,
  NotFoundError,
  UpstreamError,
  ValidationError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import {
  canonicalJson,
  type EventDataMap,
  type EventSink,
} from '@svanschooten/ai-office-core/events';
import { wrapExternal } from '@svanschooten/ai-office-core/external-content';
import { setTimeout as delay } from 'timers/promises';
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
  AskedQuestion,
  CallResult,
  Connections,
  ConnectionUser,
  OfferedTool,
  OfficeAnswer,
  UserAnswer,
} from './connections';
import type { UserNotice } from './user-notices';

/** More than a person reads through; nothing this large is asked. */
const MAX_ARGUMENTS = 50_000;
/** How long the user has for a question of a service, which waits for it. */
export const QUESTION_MS = 10 * 60_000;

/** How long a service has to take that no when the office stops. */
const STOP_MS = 3000;

/** A call on its way to the service, as long as this office runs. */
interface Flow {
  /** It ended; rejects only when nothing was sent. */
  done: Promise<void>;
  /** The service asked something. */
  asked: { promise: Promise<void>; resolve: () => void };
  /** Set while its question is open. */
  open?:
    | {
        id: string;
        check: AskedQuestion['check'];
        give: (answer: UserAnswer) => void;
      }
    | undefined;
  questions: number;
  /** Why the service got no yes, for the user and for the worker. */
  no?: { note: string; told: string } | undefined;
}

const UNSETTLED: readonly ConnectionCallState[] = [
  'waiting',
  'sending',
  'asks',
];

const NO = {
  denied: {
    note: 'you said no to its question',
    told: "The service asked the user to confirm it, and they said no. Don't ask for it again unless they want it.",
  },
  late: {
    note: 'its question got no answer in 10 minutes',
    told: 'The service asked the user to confirm it, and they did not answer in time.',
  },
};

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
function fenced(text: string, language = 'json'): string {
  const longest = Math.max(
    2,
    ...Array.from(text.matchAll(/`+/g), m => m[0].length)
  );
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}\n${text}\n${fence}`;
}

const nameOf = ({
  connection,
  tool,
}: Pick<CallRecord, 'connection' | 'tool'>) => `${connection}/${plain(tool)}`;

function signalled(): Flow['asked'] {
  let resolve = () => {};
  const promise = new Promise<void>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

function newFlow(): Flow {
  return {
    done: Promise.resolve(),
    asked: signalled(),
    questions: 0,
  };
}

const isAsking = ({ open }: Flow): boolean => open !== undefined;

/** Which call a message to its worker is about. */
const whichCall = (call: CallRecord): string => {
  const sent = call.arguments;
  const shown = sent.length <= 300 ? sent : `${sent.slice(0, 300)}…`;
  return `your call of ${nameOf(call)} with ${wrapExternal(shown, 'worker')}`;
};

/** A question as lines of text, with every character in sight. */
const asText = ({ text, fields }: ServiceQuestion): string =>
  [
    ...text.split('\n'),
    ...fields.map(
      f =>
        `- ${f.name}: ${f.label}${f.hint === undefined ? '' : ` (${f.hint})`}${f.options === undefined ? '' : ` [${f.options.map(o => o.value).join(', ')}]`}${f.required ? '' : ', may be left out'}`
    ),
  ]
    .map(line => visibleJson(line).slice(1, -1).replaceAll('\\"', '"'))
    .join('\n');

/** Without what follows the `?`, which may be a key: messages are kept. */
function shortAddress(url = ''): string {
  const [address, query] = url.split('?', 2);
  return query === undefined ? address! : `${address!}?…`;
}

export class ConnectionCalls implements ConnectionCallService {
  private readonly flows = new Map<string, Flow>();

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
    const call = await this.made(user, { connection, definition }, sent);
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

  /** Send a call that doesn't ask; it still waits when the service asks. */
  async direct(
    user: ConnectionUser,
    tool: OfferedTool,
    record: ConnectionRecord,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<CallResult | OfficeAnswer> {
    const flow = newFlow();
    // Once the user is asked, the call no longer ends with the turn
    const turn = new AbortController();
    const stop = () => turn.abort(signal?.reason);
    if (signal?.aborted === true) stop();
    signal?.addEventListener('abort', stop);
    let call: CallRecord | undefined;
    let opening: Promise<UserAnswer | undefined> | undefined;
    const open = async (question: AskedQuestion) => {
      const id = newId();
      const { shown, answer } = this.prepare(id, flow, question);
      const made: CallRecord = {
        ...(await this.made(user, tool, canonicalJson(args))),
        id,
        state: 'asks',
        question: shown,
      };
      const message = await this.questionOf(made);
      const { outcome } = await this.store.open(made, MAX_OPEN_CALLS, message);
      if (outcome !== 'opened') {
        flow.open?.give({ action: 'cancel' });
        return answer;
      }
      call = made;
      this.flows.set(id, flow);
      await this.isAsked(made, flow, message);
      return answer;
    };
    const sending = this.office.send(
      record,
      tool.definition,
      args,
      { projectId: user.projectId!, workerId: user.workerId },
      {
        signal: turn.signal,
        ask: async question => {
          // One at a time: the user sees the first
          if (isAsking(flow)) return { action: 'cancel' };
          if (call !== undefined) return this.put(call, flow, question);
          signal?.removeEventListener('abort', stop);
          const answer = open(question);
          opening = answer;
          return answer;
        },
      }
    );
    try {
      const result = await Promise.race([
        sending,
        flow.asked.promise.then(() => undefined),
      ]);
      if (result !== undefined && opening === undefined) return result;
    } catch (error) {
      if (opening === undefined) throw error;
    } finally {
      signal?.removeEventListener('abort', stop);
    }
    // The service may have gone on, or gone, while its question was written
    // down: wait until that is done, so the call is never left open
    await Promise.race([opening, flow.asked.promise]);
    if (call === undefined) return sending;
    const waits = call;
    flow.done = sending.then(
      result => this.arrived(waits, flow, result),
      () => this.lost(waits, 'the connection broke after sending began')
    );
    this.follow(waits.id, flow);
    return {
      message:
        "The service wants the user to confirm this call before it does it, and they have been asked. Don't call it again; the outcome comes to you as a message, so end your turn or go on with other work.",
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
    const flow = newFlow();
    this.flows.set(id, flow);
    flow.done = this.deliver(call, flow, record, definition).then(async () => {
      // Last: the worker hears of its call also when this fails
      if (remember === true) await this.remember(call, true);
    });
    this.follow(id, flow);
    return this.next(id, flow);
  }

  async answer(
    id: string,
    {
      question,
      yes,
      values = {},
    }: {
      question: string;
      yes: boolean;
      values?: Record<string, QuestionValue> | undefined;
    }
  ): Promise<ConnectionCall> {
    const call = await this.found(id);
    const flow = this.flows.get(id);
    if (call.state !== 'asks' || flow?.open === undefined) {
      throw new ConflictError(
        `The service asks nothing now: this call is ${call.state}`
      );
    }
    if (flow.open.id !== question) {
      throw new ConflictError(
        'The service asks something else by now: look at the call again'
      );
    }
    const problem = yes ? flow.open.check(values) : undefined;
    if (problem !== undefined) throw new ValidationError('values', problem);
    const taken = await this.reply(
      id,
      flow,
      yes ? { action: 'accept', content: values } : { action: 'decline' },
      yes ? undefined : NO.denied
    );
    if (!taken) throw new ConflictError('This question was answered already');
    await this.record(call, yes ? 'confirmed' : 'denied', 'user');
    return this.next(id, flow);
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

  /** Close the waiting calls that can't be sent any more. */
  async close(
    which: (call: CallRecord) => boolean,
    why: string,
    tellWorker = true
  ): Promise<void> {
    for (const call of await this.store.unsettled()) {
      if (!which(call)) continue;
      if (call.state === 'waiting') await this.drop(call, why, tellWorker);
      const flow = this.flows.get(call.id);
      if (call.state === 'asks' && flow !== undefined) {
        const no = { note: why, told: `Nobody confirmed it: ${why}.` };
        await this.reply(call.id, flow, { action: 'cancel' }, no);
      }
    }
  }

  /** The office stops: say no to what is still asked, while that can be done. */
  async stop(): Promise<void> {
    const flows = [...this.flows.values()].filter(f => f.open !== undefined);
    if (flows.length === 0) return;
    await this.close(call => call.state === 'asks', 'the office stopped');
    const enough = new AbortController();
    await Promise.race([
      Promise.allSettled(flows.map(f => f.done)),
      delay(STOP_MS, undefined, { signal: enough.signal }),
    ]);
    enough.abort();
  }

  /** Before the office takes calls: one that was on its way may have arrived. */
  async recover(): Promise<void> {
    for (const call of await this.store.unsettled()) {
      if (call.state !== 'waiting') {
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
      if (state === undefined || !UNSETTLED.includes(state)) {
        await this.deps.answered(id);
      }
    }
  }

  private async made(
    user: ConnectionUser,
    { connection, definition }: Pick<OfferedTool, 'connection' | 'definition'>,
    sent: string
  ): Promise<CallRecord> {
    const worker = await this.deps.worker(user.workerId);
    const at = new Date().toISOString();
    return {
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
  }

  /** Until the call ends, or the service asks the next thing. */
  private async next(id: string, flow: Flow): Promise<ConnectionCall> {
    await Promise.race([flow.done, flow.asked.promise]);
    return this.get(id);
  }

  private follow(id: string, flow: Flow): void {
    void flow.done
      .catch((error: unknown) =>
        Logger.warn('A call to a connection ended badly', {
          callId: id,
          error: errorMessage(error),
        })
      )
      .finally(() => {
        // The service went on without the answer
        flow.open?.give({ action: 'cancel' });
        this.flows.delete(id);
      });
  }

  private async deliver(
    call: CallRecord,
    flow: Flow,
    record: ConnectionRecord,
    definition: OfferedTool['definition']
  ): Promise<void> {
    let began = false;
    let result: CallResult;
    try {
      result = await this.office.send(
        record,
        definition,
        JSON.parse(call.arguments) as Record<string, unknown>,
        call,
        {
          sending: () => {
            began = true;
          },
          ask: question => this.put(call, flow, question),
        }
      );
    } catch (error) {
      if (!began) {
        await this.store.move(call.id, 'sending', 'waiting');
        throw new UpstreamError(
          `Nothing was sent: ${errorMessage(error)}. The call still waits.`
        );
      }
      return this.lost(call, 'the connection broke after sending began');
    }
    await this.arrived(call, flow, result, 'The user allowed');
  }

  /** The service answered. */
  private async arrived(
    call: CallRecord,
    { questions, no }: Flow,
    { ok, text }: CallResult,
    allowed?: string
  ): Promise<void> {
    await this.settle(call, ok ? 'sent' : 'failed', no?.note);
    const confirmed =
      questions === 0
        ? []
        : [
            no?.told ??
              // Not "said yes": a form can have a choice such as deny in it
              'The service asked the user something first, and they answered. Only what the service says next tells if it was done.',
          ];
    await this.tell(
      call,
      [
        allowed === undefined
          ? `This is about ${whichCall(call)}.`
          : `${allowed} ${whichCall(call)}, and the office sent it.`,
        ...confirmed,
        `${ok ? 'The service answered:' : 'The service says that it failed:'}\n\n${wrapExternal(text || '(no result)', 'connection', call.connection)}`,
      ].join(' ')
    );
  }

  /** Put a question of the service to the user, with the call it is about. */
  private async put(
    call: CallRecord,
    flow: Flow,
    question: AskedQuestion
  ): Promise<UserAnswer> {
    // One at a time: the user sees the first
    if (isAsking(flow)) return { action: 'cancel' };
    const { shown, answer } = this.prepare(call.id, flow, question);
    const message = await this.questionOf({ ...call, question: shown });
    if (await this.store.asks(call.id, shown, message)) {
      await this.isAsked(call, flow, message);
    } else {
      flow.open?.give({ action: 'cancel' });
    }
    return answer;
  }

  /** Before anyone can see the question, so no answer to it is missed. */
  private prepare(
    callId: string,
    flow: Flow,
    { text, fields, check }: AskedQuestion
  ): { shown: ServiceQuestion; answer: Promise<UserAnswer> } {
    const id = newId();
    const until = new Date(Date.now() + QUESTION_MS).toISOString();
    const answer = new Promise<UserAnswer>(resolve => {
      const late = setTimeout(
        () =>
          void this.reply(callId, flow, { action: 'cancel' }, NO.late).catch(
            (error: unknown) => {
              Logger.warn('Could not keep that a question got no answer', {
                callId,
                error: errorMessage(error),
              });
              flow.open?.give({ action: 'cancel' });
            }
          ),
        QUESTION_MS
      );
      late.unref();
      flow.open = {
        id,
        check,
        give: given => {
          clearTimeout(late);
          flow.open = undefined;
          resolve(given);
        },
      };
    });
    return { shown: { id, text, fields, until }, answer };
  }

  private async isAsked(
    call: CallRecord,
    flow: Flow,
    message: Message
  ): Promise<void> {
    flow.questions += 1;
    flow.asked.resolve();
    this.deps.asked(message);
    await this.record(call, 'asks', 'system');
  }

  /** Answer the service; false when another answer was first. */
  private async reply(
    id: string,
    flow: Flow,
    answer: UserAnswer,
    no?: Flow['no']
  ): Promise<boolean> {
    if (!(await this.store.move(id, 'asks', 'sending'))) return false;
    flow.no = no;
    flow.asked = signalled();
    flow.open?.give(answer);
    return true;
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
      markdown: `${plain(call.workerName)} called \`${nameOf(call)}\`, and ${why}. It may have been done. It is not tried again: look at the service. \`ai-office connection call ${call.id}\` shows what was sent.`,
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
    if (!(await this.store.move(call.id, 'sending', state, why))) {
      await this.store.move(call.id, 'asks', state, why);
    }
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
    const { question } = call;
    const asks = question !== undefined;
    return {
      id: call.id,
      from: `worker:${call.workerId}`,
      to: 'user',
      intent: 'request',
      subject: asks
        ? `${plain(call.connection)} asks you to confirm a call`
        : `A call to ${nameOf(call)} waits for you`,
      markdown: [
        ...(asks
          ? [
              `The service has a call of ${plain(call.workerName)}, and asks you this before it does it. These are its own words:`,
              fenced(asText(question), 'text'),
            ]
          : [
              `${plain(call.workerName)} wants to use a tool that asks you first. Nothing has been sent.`,
            ]),
        [
          `- Service: ${service === undefined ? '' : `${service}, `}connection \`${call.connection}\` at ${plain(shortAddress(record?.url))}`,
          `- Tool: \`${plain(call.tool)}\``,
          `- Worker: ${plain(call.workerName)} (${call.workerId})`,
          `- Project: ${plain(project?.name ?? call.projectId)} (${call.projectId})`,
        ].join('\n'),
        asks ? 'What was sent:' : 'All that will be sent:',
        fenced(visibleJson(JSON.parse(call.arguments))),
        ...(asks
          ? [
              `Answer with \`ai-office connection answer ${call.id} yes\` or \`no\`, before ${question.until}. Without an answer the office says no.`,
            ]
          : [
              `Allow this call with \`ai-office connection approve ${call.id}\`, or refuse it with \`ai-office connection refuse ${call.id} "why"\`.`,
              'With `--remember` your answer counts for this tool from now on. Allowed: later calls go out without asking, unseen, in every project with this connection. Refused: the tool is turned off.',
            ]),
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
