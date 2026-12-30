/**
 * The connections of the office (ADR-033): what the user added and agreed
 * to, which project has it, and each call a worker makes through one.
 */
import { createHash } from 'node:crypto';
import type {
  Connection,
  ConnectionGrant,
  ConnectionService,
  ConnectionTool,
  NewConnection,
  Outgoing,
  ProjectConnections,
  ToolChoice,
  ToolDefinition,
} from '@svanschooten/ai-office-core/connections';
import { MAX_CONNECTION_TOOLS } from '@svanschooten/ai-office-core/connections';
import type { SecretStore } from '@svanschooten/ai-office-core/config/secret-store';
import {
  ConflictError,
  LimitExceededError,
  NotFoundError,
  UpstreamError,
  ValidationError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import {
  canonicalJson,
  type EventSink,
} from '@svanschooten/ai-office-core/events';
import type {
  ConnectionRecord,
  ConnectionRepository,
  ToolRecord,
} from '../store/repositories/connections';
import { ConnectionCalls, type CallDeps } from './connection-calls';
import type { UserNotice } from './user-notices';
import {
  SignInNeededError,
  type KeptSignIn,
  type SignInKeeper,
} from './google/keeper';

/** A server, and the key for it. */
export interface McpServer {
  url: string;
  /** Its address may be of this computer or the local network. */
  local: boolean;
  key?: string | undefined;
}

export interface CallResult {
  /** False when the tool itself said that it failed. */
  ok: boolean;
  text: string;
}

export interface McpCaller {
  tools(server: McpServer): Promise<ToolDefinition[]>;
  call(
    server: McpServer,
    tool: ToolDefinition,
    args: Record<string, unknown>,
    signal?: AbortSignal,
    /** Called once the arguments may reach the server. */
    sending?: () => void
  ): Promise<CallResult>;
}

/** How long a list of tools is trusted before a call looks again. */
const FRESH_MS = 60 * 60_000;
/** Calls in a row that may fail before the connection is put aside. */
const MAX_FAILURES = 3;
/** How long it is then left alone. */
const ASIDE_MS = 5 * 60_000;

/** Most of a tool's name that every provider takes. */
const MAX_TOOL_ID = 64;

/** The worker that asks. */
export interface ConnectionUser {
  workerId: string;
  projectId: string | undefined;
  position: string;
  /** A project manager plans, and gets none. */
  manager: boolean;
  /** The task it is on, which waits when a call of it does. */
  taskId?: string | undefined;
}

/** What the office says itself in place of a server's answer. */
export interface OfficeAnswer {
  message: string;
}

/** A tool as a worker gets it, in the words the user agreed to. */
export interface OfferedTool {
  id: string;
  connection: string;
  definition: ToolDefinition;
  /** Whether each call waits for the user. */
  ask: boolean;
}

/** What a worker has beside its position's tools. */
export interface OutsideAccess {
  tools: OfferedTool[];
  /** Whether it may use the web, also from a sandbox. */
  web: boolean;
}

/** What a worker asks of the connections. */
/** Gives a project what it starts with. */
export type ConnectionGiver = Pick<ConnectionService, 'give'> & {
  /** Throws when a project in this folder can't have these. */
  checkGrants(
    grants: readonly ConnectionGrant[],
    folder: string
  ): Promise<void>;
};

export interface ConnectionAccess {
  access(user: ConnectionUser): Promise<OutsideAccess>;
  call(
    user: ConnectionUser,
    toolId: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<string | OfficeAnswer>;
  /** For each call of a worker that waits, the task it was made for. */
  waitingCalls(workerId: string): Promise<(string | undefined)[]>;
  /** Before it uses the web: kept, or refused where that is off. */
  web(
    user: ConnectionUser,
    kind: 'browse' | 'search',
    target: string
  ): Promise<void>;
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

export const versionOf = (tool: ToolDefinition): string =>
  hash(canonicalJson(tool)).slice(0, 16);

/** A name every provider takes; one that had to change gets a mark of its own. */
export function toolIdOf(connection: string, tool: string): string {
  const id = `${connection}__${tool}`;
  if (id.length <= MAX_TOOL_ID && /^[A-Za-z0-9_-]+$/.test(id)) return id;
  const plain = id.replace(/[^A-Za-z0-9_-]/g, '_');
  return `${plain.slice(0, MAX_TOOL_ID - 9)}_${hash(id).slice(0, 8)}`;
}

const asks = (ask: boolean | undefined, { claim }: ToolDefinition) =>
  ask ?? claim !== 'reads';

export function toTool({
  offered,
  agreed,
  enabled,
  ask,
}: ToolRecord): ConnectionTool {
  const now = offered ?? agreed!;
  const version = versionOf(now);
  const same = agreed !== undefined && versionOf(agreed) === version;
  return {
    ...now,
    version,
    ask: asks(ask, now),
    state:
      offered === undefined
        ? 'gone'
        : agreed === undefined
          ? 'new'
          : !same
            ? 'changed'
            : enabled
              ? 'on'
              : 'off',
    ...(agreed === undefined || same ? {} : { agreed }),
  };
}

export interface ConnectionDeps {
  store: ConnectionRepository;
  secrets: Pick<
    SecretStore,
    'connectionKey' | 'setConnectionKey' | 'removeConnectionKey'
  >;
  client: McpCaller;
  events: EventSink;
  /** The folder of a project; undefined when there is none with that id. */
  projectFolder: (id: string) => string | undefined;
  hasPosition: (id: string, folder: string) => boolean;
  /** The backends that a project's text goes to. */
  backends: (projectId: string) => Promise<string[]>;
  notify: (notice: UserNotice & { metadata: { connection: string } }) => void;
  /** Settle the notices about a connection. */
  settled: (connection: string) => void;
  /** The connections that sign in with Google. */
  signIns?: SignInKeeper;
  env?: NodeJS.ProcessEnv;
  clock?: () => number;
  calls: CallDeps;
}

export class Connections
  implements ConnectionService, ConnectionAccess, ConnectionGiver
{
  private readonly checking = new Map<string, Promise<void>>();
  /** Calls that failed in a row, and until when it is left alone. */
  private readonly failing = new Map<
    string,
    { failures: number; until: number }
  >();

  readonly calls: ConnectionCalls;

  constructor(private readonly deps: ConnectionDeps) {
    this.calls = new ConnectionCalls(
      { ...deps.calls, connections: deps.store, events: deps.events },
      this
    );
  }

  private get store() {
    return this.deps.store;
  }

  private now(): number {
    return (this.deps.clock ?? Date.now)();
  }

  async list(): Promise<Connection[]> {
    const records = await this.store.list();
    return Promise.all(records.map(record => this.describe(record)));
  }

  async get(id: string): Promise<Connection> {
    return this.describe(await this.record(id));
  }

  async add(given: NewConnection): Promise<Connection> {
    const { id, url, local = false, key, keyEnv } = given;
    const taken = () =>
      new ConflictError(`There is already a connection "${id}"`);
    if ((await this.store.get(id)) !== undefined) throw taken();
    const tools = await this.deps.client.tools({
      url,
      local,
      key: this.keyFrom(key, keyEnv),
    });
    if ((await this.store.get(id)) !== undefined) throw taken();
    if (key === undefined) this.deps.secrets.removeConnectionKey(id);
    else this.deps.secrets.setConnectionKey(id, key);
    this.deps.signIns?.drop(id);
    const at = new Date(this.now()).toISOString();
    const record = { id, url, local, keyEnv, checkedAt: at, createdAt: at };
    await this.store.add(record);
    await this.store.offer(record, tools, at);
    await this.changed(id, 'added');
    return this.get(id);
  }

  /** Add one that signed in: its tools are read with the token just got. */
  async addSignedIn(
    id: string,
    url: string,
    signIn: KeptSignIn
  ): Promise<void> {
    const tools = await this.deps.client.tools({
      url,
      local: false,
      key: signIn.access.token,
    });
    if ((await this.store.get(id)) !== undefined) {
      throw new ConflictError(`There is already a connection "${id}"`);
    }
    this.deps.secrets.removeConnectionKey(id);
    this.deps.signIns!.keep(id, signIn);
    const at = new Date(this.now()).toISOString();
    const record = { id, url, local: false, checkedAt: at, createdAt: at };
    await this.store.add(record);
    await this.store.offer(record, tools, at);
    await this.changed(id, 'added');
  }

  /** Signed in again: its tools and projects stay. */
  async signedInAgain(id: string, signIn: KeptSignIn): Promise<void> {
    const record = await this.record(id);
    const tools = await this.deps.client.tools({
      url: record.url,
      local: record.local,
      key: signIn.access.token,
    });
    await this.record(id);
    this.deps.signIns!.keep(id, signIn);
    await this.store.setProblem(id, undefined);
    await this.took({ ...record, problem: undefined }, tools);
    await this.changed(id, 'key');
  }

  async setKey(
    id: string,
    { key, keyEnv }: { key?: string | undefined; keyEnv?: string | undefined }
  ): Promise<Connection> {
    const record = await this.record(id);
    const { url, local } = record;
    if (this.deps.signIns?.has(id) === true) {
      throw new ValidationError('api_key', `${id} signs in: sign in again`);
    }
    const found = this.keyFrom(key, keyEnv);
    if (found === undefined) {
      throw new ValidationError('api_key', 'give a key or a variable');
    }
    const tools = await this.deps.client.tools({ url, local, key: found });
    // No key is left behind of one that was removed meanwhile
    await this.record(id);
    if (key === undefined) this.deps.secrets.removeConnectionKey(id);
    else this.deps.secrets.setConnectionKey(id, key);
    await this.store.setKeyEnv(id, keyEnv);
    await this.took(record, tools);
    await this.changed(id, 'key');
    return this.get(id);
  }

  async check(id: string): Promise<Connection> {
    await this.refresh(await this.record(id));
    return this.get(id);
  }

  async setTools(
    id: string,
    choices: readonly ToolChoice[]
  ): Promise<Connection> {
    await this.record(id);
    const tools = new Map((await this.store.tools(id)).map(t => [t.name, t]));
    const chosen = choices.map(({ name, on, version, ask }) => {
      const tool = tools.get(name);
      if (tool === undefined) {
        throw new ValidationError('tools', `${id} has no tool "${name}"`);
      }
      if (!on) return { name, enabled: false };
      const { offered } = tool;
      if (offered === undefined) {
        throw new ValidationError('tools', `${id} no longer has "${name}"`);
      }
      // Whether it asks is no new agreement: what is on stays what it was
      if (version === undefined && ask !== undefined) {
        if (toTool(tool).state === 'on') return { name, enabled: true, ask };
      }
      // What is agreed to is what was seen, not what it has become
      if (version !== versionOf(offered)) {
        throw new ConflictError(
          `"${name}" changed since you looked at it: look again`
        );
      }
      return {
        name,
        enabled: true,
        agreed: offered,
        ask: asks(ask, offered),
      };
    });
    const on = new Set(
      [...tools.values()].filter(t => toTool(t).state === 'on').map(t => t.name)
    );
    for (const { name, enabled } of chosen) {
      if (enabled) on.add(name);
      else on.delete(name);
    }
    for (const projectId of await this.store.projectsWith(id)) {
      await this.checkCount(
        (await this.store.grants(projectId)).map(g => g.connection),
        { [id]: on.size }
      );
    }
    await this.store.choose(id, chosen);
    await this.changed(
      id,
      'tools',
      chosen.map(({ name, enabled }) => `${enabled ? '+' : '-'}${name}`)
    );
    this.settleIfAgreed(await this.get(id));
    return this.get(id);
  }

  async remove(id: string): Promise<void> {
    await this.record(id);
    await this.store.remove(id);
    this.deps.secrets.removeConnectionKey(id);
    await this.deps.signIns?.remove(id);
    await this.calls.close(
      call => call.connection === id,
      'the connection was removed'
    );
    this.failing.delete(id);
    this.deps.settled(id);
    await this.changed(id, 'removed');
  }

  async ofProject(projectId: string): Promise<ProjectConnections> {
    this.folderOf(projectId);
    return {
      connections: await this.store.grants(projectId),
      web: (await this.store.web(projectId)) ?? true,
      backends: await this.deps.backends(projectId),
    };
  }

  async give(
    projectId: string,
    { connections, web }: Pick<ProjectConnections, 'connections' | 'web'>
  ): Promise<ProjectConnections> {
    await this.checkGrants(connections, this.folderOf(projectId));
    const ids = connections.map(c => c.connection);
    await this.store.give(projectId, connections, web);
    await this.deps.events.emit({
      type: 'project.connections',
      actor: 'user',
      projectId,
      data: { connections: ids, web },
    });
    return this.ofProject(projectId);
  }

  async checkGrants(
    grants: readonly ConnectionGrant[],
    folder: string
  ): Promise<void> {
    const ids = grants.map(c => c.connection);
    if (new Set(ids).size !== ids.length) {
      throw new ValidationError('connections', 'names one twice');
    }
    for (const { connection, positions } of grants) {
      await this.record(connection);
      const unknown = positions?.find(p => !this.deps.hasPosition(p, folder));
      if (unknown !== undefined) {
        throw new ValidationError(
          'connections',
          `there is no position "${unknown}"`
        );
      }
    }
    await this.checkCount(ids);
  }

  async outgoing(projectId: string): Promise<Outgoing[]> {
    this.folderOf(projectId);
    return this.store.outgoing(projectId);
  }

  async access(user: ConnectionUser): Promise<OutsideAccess> {
    const { projectId, position, manager } = user;
    if (projectId === undefined) return { tools: [], web: true };
    const web = (await this.store.web(projectId)) ?? true;
    if (manager) return { tools: [], web };
    const tools: OfferedTool[] = [];
    for (const grant of await this.store.grants(projectId)) {
      const { connection, positions } = grant;
      if (positions !== undefined && !positions.includes(position)) continue;
      for (const tool of await this.store.tools(connection)) {
        if (tool.agreed === undefined || toTool(tool).state !== 'on') continue;
        tools.push({
          id: toolIdOf(connection, tool.name),
          connection,
          definition: tool.agreed,
          ask: asks(tool.ask, tool.agreed),
        });
      }
    }
    return { tools, web };
  }

  async call(
    user: ConnectionUser,
    toolId: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<string | OfficeAnswer> {
    // As it is now: the user may have turned it off during the turn
    let tool = await this.usable(user, toolId);
    const { connection } = tool;
    const aside = this.failing.get(connection);
    if (aside !== undefined && aside.until > this.now()) {
      throw new UpstreamError(
        `The connection ${connection} does not work now. The user knows; go on without it, or say what you miss.`
      );
    }
    const record = await this.record(connection);
    try {
      if (await this.freshen(record)) tool = await this.usable(user, toolId);
      if (tool.ask) return await this.calls.ask(user, tool, args);
      const result = await this.send(
        record,
        tool.definition,
        args,
        { projectId: user.projectId!, workerId: user.workerId },
        signal
      );
      return result.ok
        ? result.text || '(no result)'
        : `The tool says it failed: ${result.text}`;
    } catch (error) {
      if (!(error instanceof UpstreamError)) throw error;
      throw new UpstreamError(
        `The connection ${connection} failed: ${error.message}`
      );
    }
  }

  waitingCalls(workerId: string): Promise<(string | undefined)[]> {
    return this.calls.waitingTasks(workerId);
  }

  /** Read the list of tools again if it is old; whether it was. */
  async freshen(record: ConnectionRecord): Promise<boolean> {
    if (this.now() - Date.parse(record.checkedAt) <= FRESH_MS) return false;
    try {
      await this.refresh(record);
    } catch (error) {
      if (error instanceof UpstreamError) await this.trouble(record, error);
      throw error;
    }
    return true;
  }

  private async trouble(
    record: ConnectionRecord,
    error: UpstreamError
  ): Promise<void> {
    // Told already, and waiting will not help
    if (error instanceof SignInNeededError) {
      await this.store.setProblem(record.id, error.message);
    } else await this.failed(record, error);
    // Its token may be why: the next try gets a new one
    this.deps.signIns?.renew(record.id);
  }

  /** Send one call and keep it in the log. */
  async send(
    record: ConnectionRecord,
    definition: ToolDefinition,
    args: Record<string, unknown>,
    { projectId, workerId }: { projectId: string; workerId: string },
    signal?: AbortSignal,
    sending?: () => void
  ): Promise<CallResult> {
    try {
      const server = await this.serverOf(record);
      // Kept first: what was sent stays known when the office stops here
      await this.store.noteOutgoing(projectId, {
        workerId,
        kind: 'call',
        target: `${record.id}/${definition.name}`,
        sent: args,
      });
      const result = await this.deps.client.call(
        server,
        definition,
        args,
        signal,
        sending
      );
      await this.works(record);
      return result;
    } catch (error) {
      if (error instanceof UpstreamError) await this.trouble(record, error);
      throw error;
    }
  }

  async web(
    { projectId, workerId }: ConnectionUser,
    kind: 'browse' | 'search',
    target: string
  ): Promise<void> {
    if (projectId === undefined) return;
    const web = await this.store.web(projectId);
    if (web === undefined) return;
    if (!web) throw new Error('The user turned the web off for this project');
    await this.store.noteOutgoing(projectId, { workerId, kind, target });
  }

  private async usable(
    user: ConnectionUser,
    toolId: string
  ): Promise<OfferedTool> {
    const tool = (await this.access(user)).tools.find(t => t.id === toolId);
    if (tool === undefined) {
      throw new Error(`${toolId} is off now: go on without it`);
    }
    return tool;
  }

  private async record(id: string): Promise<ConnectionRecord> {
    const record = await this.store.get(id);
    if (record === undefined) throw new NotFoundError('Connection', id);
    return record;
  }

  private folderOf(projectId: string): string {
    const folder = this.deps.projectFolder(projectId);
    if (folder === undefined) throw new NotFoundError('Project', projectId);
    return folder;
  }

  /** The key to try; a variable that is named has to be there. */
  private keyFrom(
    key: string | undefined,
    keyEnv: string | undefined
  ): string | undefined {
    if (keyEnv === undefined) return key;
    const value = (this.deps.env ?? process.env)[keyEnv];
    if (value === undefined || value === '') {
      throw new ValidationError(
        'api_key_env',
        `${keyEnv} is not set where the daemon runs`
      );
    }
    return value;
  }

  private async serverOf({
    id,
    url,
    local,
    keyEnv,
  }: ConnectionRecord): Promise<McpServer> {
    const { signIns } = this.deps;
    if (signIns?.has(id) === true) {
      return { url, local, key: await signIns.accessToken(id, url) };
    }
    if (keyEnv === undefined) {
      return { url, local, key: this.deps.secrets.connectionKey(id) };
    }
    const key = (this.deps.env ?? process.env)[keyEnv];
    if (key === undefined || key === '') {
      throw new UpstreamError(`${keyEnv} is not set where the daemon runs`);
    }
    return { url, local, key };
  }

  private async describe(record: ConnectionRecord): Promise<Connection> {
    const { keyEnv, ...rest } = record;
    const signedIn = this.deps.signIns?.has(record.id) === true;
    return {
      ...rest,
      ...(signedIn ? { sending: this.deps.signIns!.sends(record.id) } : {}),
      keySource: signedIn
        ? 'sign-in'
        : keyEnv !== undefined
          ? 'env'
          : this.deps.secrets.connectionKey(record.id) === undefined
            ? 'none'
            : 'secret',
      ...(keyEnv === undefined ? {} : { keyEnv }),
      tools: (await this.store.tools(record.id)).map(toTool),
      projects: await this.store.projectsWith(record.id),
    };
  }

  /** Each tool costs tokens in every call, and small models lose their way. */
  private async checkCount(
    connections: readonly string[],
    known: Readonly<Record<string, number>> = {}
  ): Promise<void> {
    let count = 0;
    for (const id of connections) {
      count +=
        known[id] ??
        (await this.store.tools(id)).filter(t => toTool(t).state === 'on')
          .length;
    }
    if (count > MAX_CONNECTION_TOOLS) {
      throw new LimitExceededError(
        `A project can have ${MAX_CONNECTION_TOOLS} tools of connections, and this makes ${count}. Turn off what it doesn't need.`
      );
    }
  }

  /** Read the list of tools again; once for all who ask meanwhile. */
  private refresh(record: ConnectionRecord): Promise<void> {
    const { id } = record;
    const running = this.checking.get(id);
    if (running !== undefined) return running;
    const check = (async () => {
      const before = await this.get(id);
      try {
        const tools = await this.deps.client.tools(await this.serverOf(record));
        await this.took(record, tools);
      } catch (error) {
        await this.store.setProblem(id, errorMessage(error));
        throw error;
      }
      const after = new Map((await this.get(id)).tools.map(t => [t.name, t]));
      const lost = before.tools
        .filter(t => t.state === 'on' && after.get(t.name)?.state !== 'on')
        .map(t => t.name);
      if (lost.length > 0) this.toldChanged(id, lost);
    })().finally(() => this.checking.delete(id));
    this.checking.set(id, check);
    return check;
  }

  private async took(
    record: ConnectionRecord,
    tools: readonly ToolDefinition[]
  ): Promise<void> {
    const at = new Date(this.now()).toISOString();
    if (!(await this.store.offer(record, tools, at))) {
      throw new NotFoundError('Connection', record.id);
    }
    this.failing.delete(record.id);
    const now = await this.get(record.id);
    await this.store.forgetAllowed(
      record.id,
      now.tools
        .filter(t => t.state === 'changed' || t.state === 'gone')
        .map(t => t.name)
    );
    this.settleIfAgreed(now);
  }

  /** The notices are over once it works and nothing of it changed. */
  private settleIfAgreed({ id, problem, tools }: Connection): void {
    if (
      problem === undefined &&
      !tools.some(t => t.state === 'changed' || t.state === 'gone')
    ) {
      this.deps.settled(id);
    }
  }

  private toldChanged(id: string, tools: readonly string[]): void {
    this.deps.notify({
      notify: { kind: 'problems', text: `Tools of ${id} changed` },
      subject: `Tools of ${id} changed`,
      markdown: `The connection \`${id}\` now says something else of these tools, or has them no more: ${tools.map(t => `\`${t}\``).join(', ')}. They are off, and workers go on without them.\n\nSee what changed with \`ai-office connection show ${id}\`, and turn on what you still agree to with \`ai-office connection allow ${id} <tool>\`.`,
      metadata: { connection: id },
    });
  }

  private async works(record: ConnectionRecord): Promise<void> {
    const failed = this.failing.delete(record.id);
    if (!failed && record.problem === undefined) return;
    await this.store.setProblem(record.id, undefined);
    this.settleIfAgreed(await this.get(record.id));
  }

  private async failed(
    { id }: ConnectionRecord,
    error: UpstreamError
  ): Promise<void> {
    await this.store.setProblem(id, error.message);
    const failures = (this.failing.get(id)?.failures ?? 0) + 1;
    const aside = failures >= MAX_FAILURES;
    this.failing.set(id, {
      failures,
      until: aside ? this.now() + ASIDE_MS : 0,
    });
    if (!aside) return;
    this.deps.notify({
      notify: { kind: 'problems', text: `The connection ${id} does not work` },
      subject: `The connection ${id} does not work`,
      markdown: `Calls to \`${id}\` fail: ${error.message}. Workers go on without it, and the office tries again after a few minutes.\n\nTry it with \`ai-office connection check ${id}\`, or give another key with \`ai-office connection key ${id} --api-key -\`.`,
      metadata: { connection: id },
    });
  }

  private async changed(
    connection: string,
    what: 'added' | 'key' | 'tools' | 'removed',
    tools?: string[]
  ): Promise<void> {
    await this.deps.events.emit({
      type: 'connection.changed',
      actor: 'user',
      data: { connection, what, ...(tools === undefined ? {} : { tools }) },
    });
  }
}
