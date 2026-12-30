/**
 * Connections (ADR-033): MCP servers the user added, whose tools workers get
 * in the projects the user gave them to. The office makes each call.
 */
import type { TextRule } from './text-rule';

/** Where the user makes a Google client of their own, in one page. */
export const GOOGLE_SETUP_URL =
  'https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true';

/** One that signs in with Google in place of taking a key. */
const google = (name: string, url: string) =>
  ({
    name,
    url,
    auth: 'google',
    env: '',
    keysUrl: GOOGLE_SETUP_URL,
    keyAdvice: 'You sign in with Google, with a client of your own.',
  }) as const;

/** Services the office knows the address of. */
export const CONNECTION_SERVICES = {
  github: {
    name: 'GitHub',
    // Only its tools that read
    url: 'https://api.githubcopilot.com/mcp/readonly',
    // All its tools
    sendingUrl: 'https://api.githubcopilot.com/mcp/',
    env: 'GITHUB_PERSONAL_ACCESS_TOKEN',
    keysUrl: 'https://github.com/settings/personal-access-tokens/new',
    keyAdvice:
      'Make a fine-grained token, for only the repositories it is about and with only rights to read.',
    sendingKeyAdvice:
      'Make a fine-grained token, for only the repositories it is about and with only the rights it needs to write what you want it to.',
  },
  gitlab: {
    name: 'GitLab',
    url: 'https://gitlab.com/api/v4/mcp',
    env: 'GITLAB_TOKEN',
    keysUrl:
      'https://gitlab.com/-/user_settings/personal_access_tokens/granular/new',
    keyAdvice:
      'Make a fine-grained token with "MCP tool: Execute" and only the rights it needs: to read, unless you want it to send. GitLab refuses the older kind here.',
  },
  gmail: google('Gmail', 'https://gmailmcp.googleapis.com/mcp/v1'),
  'google-calendar': google(
    'Google Calendar',
    'https://calendarmcp.googleapis.com/mcp/v1'
  ),
} as const;
export const CONNECTION_SERVICE_IDS = Object.keys(
  CONNECTION_SERVICES
) as (keyof typeof CONNECTION_SERVICES)[];
export type ConnectionServiceId = keyof typeof CONNECTION_SERVICES;

/** What a connection is called, and what its tools' names start with. */
export const CONNECTION_ID = /^[a-z][a-z0-9-]{0,19}$/;

/** Tools of connections that one project can have: each costs tokens. */
export const MAX_CONNECTION_TOOLS = 20;

/** What a server says of a tool about itself; nobody checked it. */
export type ToolClaim = 'reads' | 'changes' | 'none';

/** A tool as the server describes it. */
export interface ToolDefinition {
  name: string;
  description: string;
  /** The arguments it takes, as a JSON schema. */
  inputSchema: Record<string, unknown>;
  claim: ToolClaim;
}

/**
 * - `new`: the user hasn't agreed to it
 * - `on`: workers can use it
 * - `off`: agreed to before, and off
 * - `changed`: it is not what the user agreed to, so it is off
 * - `gone`: the server has it no more
 */
export const TOOL_STATES = ['new', 'on', 'off', 'changed', 'gone'] as const;
export type ConnectionToolState = (typeof TOOL_STATES)[number];

export interface ConnectionTool extends ToolDefinition {
  /** Changes with any part of the definition. */
  version: string;
  state: ConnectionToolState;
  /** Whether each call waits for the user; else it is allowed. */
  ask: boolean;
  /** What the user agreed to, when the server says something else now. */
  agreed?: ToolDefinition | undefined;
}

export interface Connection {
  id: string;
  url: string;
  /** Its address may be of this computer or the local network. */
  local: boolean;
  keySource: 'env' | 'secret' | 'sign-in' | 'none';
  /** Signed in with Google: whether it may also send and change. */
  sending?: boolean | undefined;
  /** The variable its key is read from. */
  keyEnv?: string | undefined;
  /** What went wrong the last time, until it works again. */
  problem?: string | undefined;
  /** When its list of tools was read. */
  checkedAt: string;
  createdAt: string;
  tools: ConnectionTool[];
  /** The projects that have it. */
  projects: string[];
}

export interface NewConnection {
  id: string;
  url: string;
  local?: boolean | undefined;
  key?: string | undefined;
  keyEnv?: string | undefined;
}

/** Turning a tool on is agreeing to the version you saw. */
export interface ToolChoice {
  name: string;
  on: boolean;
  version?: string | undefined;
  /** Without it, one that says it reads is allowed and another asks. */
  ask?: boolean | undefined;
}

/** A connection of a project, for all its workers or some positions. */
export interface ConnectionGrant {
  connection: string;
  positions?: string[] | undefined;
}

/** What may come in from outside and go out, chosen when a project starts. */
export interface OutsideChoice {
  connections?: ConnectionGrant[] | undefined;
  /** On when unset. */
  web?: boolean | undefined;
  /** Which models may get its text; the office's setting when unset. */
  textRule?: TextRule | undefined;
}

export interface ProjectConnections {
  connections: ConnectionGrant[];
  /** Whether workers may use the web, also from a sandbox. */
  web: boolean;
  /** The backends its workers' text goes to. */
  backends: string[];
}

export const OUTGOING_KINDS = ['call', 'browse', 'search'] as const;
export type OutgoingKind = (typeof OUTGOING_KINDS)[number];

/** Something a worker sent out of a project that had a connection. */
export interface Outgoing {
  number: number;
  at: string;
  workerId: string;
  kind: OutgoingKind;
  /** The tool as `github/issue_read`, the address, or the search. */
  target: string;
  /** The arguments of a call, as they were sent. */
  sent?: Record<string, unknown> | undefined;
}

/** Start a sign-in with Google: for a new connection, or one again. */
export interface SignInStart {
  id: string;
  /** For a new connection; left out to sign in again. */
  service?: ConnectionServiceId | undefined;
  /** Also send and change; else what it had, or only read. */
  sending?: boolean | undefined;
  /** The user's Google client; left out when the office has it. */
  clientId?: string | undefined;
  clientSecret?: string | undefined;
}

export interface SignInState {
  id: string;
  state: 'waiting' | 'done' | 'failed';
  /** Why it failed, for the user. */
  problem?: string | undefined;
  /** Rights that were asked and not given. */
  missing?: string[] | undefined;
}

export interface SignInService {
  /** The address at Google to open. */
  start(sign: SignInStart): Promise<{ id: string; address: string }>;
  status(id: string): SignInState;
  /** With the address of the page that didn't load. */
  finish(id: string, address: string): Promise<SignInState>;
  hasClient(): boolean;
  forgetClient(): void;
}

/** Most calls of one worker that can wait for the user. */
export const MAX_OPEN_CALLS = 5;

/**
 * - `waiting`: for the user; nothing was sent
 * - `sending`: allowed, and on its way
 * - `asks`: on its way, and the service wants an answer of the user first
 * - `sent`: the service answered
 * - `failed`: the service said that it failed
 * - `refused`: by the user
 * - `closed`: it can't be sent any more
 * - `unknown`: sending began and no answer came; it may have been done
 */
export const CONNECTION_CALL_STATES = [
  'waiting',
  'sending',
  'asks',
  'sent',
  'failed',
  'refused',
  'closed',
  'unknown',
] as const;
export type ConnectionCallState = (typeof CONNECTION_CALL_STATES)[number];

export const QUESTION_FIELD_KINDS = [
  'text',
  'number',
  'yes-no',
  'choice',
  'choices',
] as const;

export type QuestionValue = string | number | boolean | string[];

/** Something to fill in with the answer to a service. */
export interface QuestionField {
  name: string;
  label: string;
  hint?: string | undefined;
  kind: (typeof QUESTION_FIELD_KINDS)[number];
  /** Of a choice. */
  options?: { value: string; label: string }[] | undefined;
  required: boolean;
  /** What the service suggests. */
  usual?: QuestionValue | undefined;
}

/** What a service asks the user during a call. It wrote all of this text. */
export interface ServiceQuestion {
  /** Its own: a service may ask more than once in one call. */
  id: string;
  text: string;
  /** None when a yes is enough. */
  fields: QuestionField[];
  /** After this the office says no. */
  until: string;
}

/** A call of a tool that asks, as a worker made it. */
export interface ConnectionCall {
  id: string;
  projectId: string;
  projectName?: string | undefined;
  workerId: string;
  workerName: string;
  connection: string;
  /** Unset once the connection is gone. */
  url?: string | undefined;
  tool: string;
  /** Of the tool as the user agreed to it. */
  version: string;
  /** All that is sent. */
  arguments: Record<string, unknown>;
  state: ConnectionCallState;
  /** Of the service, while the call is in `asks`. */
  question?: ServiceQuestion | undefined;
  /** Why it was closed or refused. */
  note?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectionCallService {
  /** Those not settled yet, oldest first. */
  list(): Promise<ConnectionCall[]>;
  get(id: string): Promise<ConnectionCall>;
  /** Send it; with `remember`, the tool asks no more. */
  allow(
    id: string,
    answer: { remember?: boolean | undefined }
  ): Promise<ConnectionCall>;
  /** Don't send it; with `remember`, turn the tool off. */
  refuse(
    id: string,
    answer: { why?: string | undefined; remember?: boolean | undefined }
  ): Promise<ConnectionCall>;
  /** Answer the service's question: yes, with what it asks for, or no. */
  answer(
    id: string,
    answer: {
      /** The question that the user saw. */
      question: string;
      yes: boolean;
      values?: Record<string, QuestionValue> | undefined;
    }
  ): Promise<ConnectionCall>;
}

/**
 * A value as JSON with every character in sight: none that is hidden,
 * reorders the text or breaks a line. It stays the same value.
 */
export function visibleJson(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(
    /(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu,
    hidden =>
      Array.from(
        { length: hidden.length },
        (_, i) => `\\u${hidden.charCodeAt(i).toString(16).padStart(4, '0')}`
      ).join('')
  );
}

export interface ConnectionService {
  /** The calls that wait for you. */
  readonly calls: ConnectionCallService;
  list(): Promise<Connection[]>;
  get(id: string): Promise<Connection>;
  /** Reads its tools first; one that can't be reached isn't added. */
  add(connection: NewConnection): Promise<Connection>;
  /** Another key, tried before it is kept. */
  setKey(
    id: string,
    key: { key?: string | undefined; keyEnv?: string | undefined }
  ): Promise<Connection>;
  /** Read the list of tools again. */
  check(id: string): Promise<Connection>;
  setTools(id: string, choices: readonly ToolChoice[]): Promise<Connection>;
  remove(id: string): Promise<void>;
  ofProject(projectId: string): Promise<ProjectConnections>;
  give(
    projectId: string,
    change: Pick<ProjectConnections, 'connections' | 'web'>
  ): Promise<ProjectConnections>;
  outgoing(projectId: string): Promise<Outgoing[]>;
}
