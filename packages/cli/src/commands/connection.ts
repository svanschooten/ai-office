import { Argument, Command, Option } from 'commander';
import * as yaml from 'yaml';
import chalk from 'chalk';
import type {
  ConnectionCall,
  McpConnection as Connection,
  McpTool as ConnectionTool,
  Outgoing,
  PostConnectionCallsByIdAnswerBody,
  ProjectConnections,
  ServiceQuestion,
} from '@svanschooten/ai-office-contract';
import {
  CONNECTION_SERVICES,
  CONNECTION_SERVICE_IDS,
  visibleJson,
} from '@svanschooten/ai-office-core/connections';
import {
  ConflictError,
  ValidationError,
} from '@svanschooten/ai-office-core/errors';
import type { Outcome, Runner } from '../action';
import { allPages } from '../api/client';
import type { CommandContext } from '../context';
import { UsageError } from '../errors';
import { excerpt, printable, printableText, table } from '../format';
import { describeGrants } from './outside';
import {
  addSignedIn,
  addedText,
  readers,
  registerSignInCommands,
  signInOptions,
  type SignInOptions,
} from './connection-sign-in';

interface KeyOptions {
  apiKey?: string;
  apiKeyEnv?: string;
}

const CLAIMS = {
  reads: 'says it only reads',
  changes: chalk.yellow('says it changes things'),
  none: chalk.yellow("doesn't say whether it changes things"),
} as const;

const STATES = {
  on: chalk.green('on'),
  asks: chalk.green('on, asks first'),
  allowed: chalk.green('on, allowed'),
  off: 'off',
  new: 'off (new)',
  changed: chalk.yellow('off: changed since you agreed'),
  gone: chalk.yellow('off: the service has it no more'),
} as const;

async function keyOf(context: CommandContext, options: KeyOptions) {
  return {
    api_key:
      options.apiKey === undefined
        ? undefined
        : (await context.text(options.apiKey)).trim(),
    api_key_env: options.apiKeyEnv,
  };
}

const withKey = (command: Command) =>
  command
    .addOption(
      new Option(
        '--api-key <key>',
        'The key, kept in secrets.yaml for your user alone; - reads it from stdin, which keeps it out of your shell history'
      ).conflicts('apiKeyEnv')
    )
    .option(
      '--api-key-env <name>',
      "Or the environment variable the daemon reads the key from; one that isn't the service's own must be listed in config/api-key-variables.txt where the daemon runs"
    );

const isOn = (tool: ConnectionTool) => tool.state === 'on';

/** All of the schema: a model reads each text in it, and any can steer it. */
function argumentsOf({
  inputSchema,
}: Pick<ConnectionTool, 'inputSchema'>): string[] {
  const { type, properties, ...rest } = inputSchema;
  if (
    type === 'object' &&
    Object.keys(properties ?? {}).length === 0 &&
    Object.keys(rest).length === 0
  ) {
    return ['    Takes: nothing'];
  }
  // As YAML: complete, and still easy to read
  const text = yaml.stringify(inputSchema, { aliasDuplicateObjects: false });
  return [
    '    Takes:',
    ...printableText(text.trimEnd()).map(line => `      ${line}`),
  ];
}

/** The whole text a model gets of a tool. */
export function describeTool(tool: ConnectionTool): string[] {
  const text = (t: Pick<ConnectionTool, 'description' | 'inputSchema'>) => [
    ...printableText(t.description).map(line => `    ${line}`),
    ...argumentsOf(t),
  ];
  return [
    `  ${chalk.bold(printable(tool.name))} (${CLAIMS[tool.claim]}): ${STATES[tool.state === 'on' ? (tool.ask ? 'asks' : 'allowed') : tool.state]}`,
    ...text(tool),
    ...(tool.agreed === undefined
      ? []
      : ['    You agreed to:', ...text(tool.agreed)]),
  ];
}

const keyText = ({ keySource, keyEnv, sending }: Connection) =>
  keySource === 'sign-in'
    ? `signed in with Google${sending === true ? ', may send and change' : ''}`
    : keySource === 'none'
      ? 'no key'
      : keySource === 'env'
        ? `key from $${keyEnv ?? ''}`
        : 'key from secrets.yaml';

export async function add(
  context: CommandContext,
  id: string,
  options: KeyOptions & { url?: string; local?: boolean } & SignInOptions
): Promise<Outcome> {
  const service = CONNECTION_SERVICE_IDS.find(s => s === id);
  if (options.url === undefined && service === undefined) {
    throw new UsageError(
      `"${id}" is not ready-made: those are ${CONNECTION_SERVICE_IDS.join(', ')}. For your own MCP server, give its address: ai-office connection add ${id} --url http://127.0.0.1:8000/mcp --local`
    );
  }
  if (options.sending === true && options.url !== undefined) {
    throw new UsageError(
      '--sending goes with a service the office knows; an address has the tools it has'
    );
  }
  const known =
    options.url === undefined && service !== undefined
      ? CONNECTION_SERVICES[service]
      : undefined;
  if (known !== undefined && 'auth' in known) {
    if (options.apiKey !== undefined || options.apiKeyEnv !== undefined) {
      throw new UsageError(
        `${known.name} takes no key: you sign in. Run: ai-office connection add ${id}`
      );
    }
    return addSignedIn(context, id, options);
  }
  if (
    known !== undefined &&
    options.apiKey === undefined &&
    options.apiKeyEnv === undefined
  ) {
    throw new UsageError(
      `${known.name} needs a key. ${options.sending === true && 'sendingKeyAdvice' in known ? known.sendingKeyAdvice : known.keyAdvice} Here: ${known.keysUrl} Then: ai-office connection add ${id}${options.sending === true ? ' --sending' : ''} --api-key -`
    );
  }
  const data = await context.client.postConnections({
    id,
    ...(options.url === undefined ? { service } : { url: options.url }),
    sending: options.sending,
    local: options.local,
    ...(await keyOf(context, options)),
  });
  return { data, text: addedText(data) };
}

async function list(context: CommandContext): Promise<Outcome> {
  const data = await allPages(query => context.client.getConnections(query));
  return {
    data,
    text:
      data.length === 0
        ? [
            'No connections. Add one:',
            `  Ready-made (${CONNECTION_SERVICE_IDS.join(', ')}): ai-office connection add github --api-key -`,
            '  Your own MCP server: ai-office connection add <name> --url <address>',
          ].join('\n')
        : table(
            data.map(c => ({
              Connection: c.id,
              Address: printable(c.url),
              Key: keyText(c),
              'Tools on': `${c.tools.filter(isOn).length} of ${c.tools.length}`,
              Projects: c.projects.length,
              Problem: c.problem === undefined ? '-' : printable(c.problem),
            }))
          ),
  };
}

async function show(
  context: CommandContext,
  id: string,
  tool: string | undefined
): Promise<Outcome> {
  const data = await context.client.getConnectionsById(id);
  const tools =
    tool === undefined ? data.tools : data.tools.filter(t => t.name === tool);
  if (tool !== undefined && tools.length === 0) {
    throw new UsageError(`${id} has no tool "${tool}"`);
  }
  return {
    data: tool === undefined ? data : tools[0],
    text: [
      `${chalk.bold(data.id)}: ${printable(data.url)} (${keyText(data)})`,
      ...(data.problem === undefined
        ? []
        : [chalk.yellow(`The last call failed: ${printable(data.problem)}`)]),
      `Projects: ${data.projects.join(', ') || 'none'}`,
      '',
      ...tools.flatMap(describeTool),
    ],
  };
}

interface AllowOptions {
  reading?: boolean;
  ask?: boolean;
  withoutAsking?: boolean;
}

async function allow(
  context: CommandContext,
  id: string,
  names: string[],
  { reading, ask, withoutAsking }: AllowOptions
): Promise<Outcome> {
  const connection = await context.client.getConnectionsById(id);
  const chosen = names.map(name => {
    const tool = connection.tools.find(t => t.name === name);
    if (tool === undefined) {
      throw new UsageError(
        `${id} has no tool "${name}": see ai-office connection show ${id}`
      );
    }
    return tool;
  });
  if (reading === true) {
    chosen.push(...readers(connection).filter(t => !chosen.includes(t)));
  } else if (names.length === 0) {
    throw new UsageError('Name the tools, or use --reading');
  }
  if (chosen.length === 0) {
    return { data: connection, text: 'Every tool that reads is on already.' };
  }
  const said = ask === true ? true : withoutAsking === true ? false : undefined;
  const asks = (t: ConnectionTool) => said ?? t.claim !== 'reads';
  for (const line of chosen.flatMap(describeTool)) context.info(line);
  const unsure = chosen.filter(t => t.claim !== 'reads');
  if (unsure.length > 0) {
    const list = unsure.map(t => printable(t.name)).join(', ');
    context.info(
      said === false
        ? chalk.yellow(
            `${list}: the service doesn't say that it only reads. Without asking, what workers send with it goes out unseen, in every project with this connection.`
          )
        : `${list}: the service doesn't say that it only reads, so each call waits until you allow it.`
    );
  }
  const asking = chosen.filter(asks).length;
  const how =
    asking === 0
      ? 'without asking'
      : asking === chosen.length
        ? 'after asking you each time'
        : `asking you first for ${asking} of them`;
  return context.ifConfirmed(
    `let workers use ${chosen.length === 1 ? 'this tool' : `these ${chosen.length} tools`} of ${id} ${how}`,
    async () => {
      const data = await context.client.putConnectionsByIdTools(id, {
        tools: chosen.map(({ name, version }) => ({
          name,
          version,
          on: true,
          ask: said,
        })),
      });
      return {
        data,
        text: chalk.green(
          `${data.tools.filter(isOn).length} tools of ${id} are on, for ${data.projects.length === 0 ? 'no project yet: ai-office connection give <project> ' + id : `${data.projects.length} project(s)`}.`
        ),
      };
    }
  );
}

async function off(
  context: CommandContext,
  id: string,
  names: string[]
): Promise<Outcome> {
  const data = await context.client.putConnectionsByIdTools(id, {
    tools: names.map(name => ({ name, on: false })),
  });
  return {
    data,
    text: `Off: ${names.join(', ')}. ${data.tools.filter(isOn).length} tools of ${id} are on.`,
  };
}

async function newKey(
  context: CommandContext,
  id: string,
  options: KeyOptions
): Promise<Outcome> {
  if (options.apiKey === undefined && options.apiKeyEnv === undefined) {
    throw new UsageError('Give the key with --api-key - or --api-key-env');
  }
  const data = await context.client.patchConnectionsById(
    id,
    await keyOf(context, options)
  );
  return { data, text: chalk.green(`${id} works with the new key.`) };
}

async function check(context: CommandContext, id: string): Promise<Outcome> {
  const data = await context.client.postConnectionsByIdCheck(id);
  const lost = data.tools.filter(
    t => t.state === 'changed' || t.state === 'gone'
  );
  return {
    data,
    text: [
      chalk.green(`${id} works, with ${data.tools.length} tools.`),
      ...(lost.length === 0
        ? []
        : ['Not what you agreed to any more:', ...lost.flatMap(describeTool)]),
    ],
  };
}

function describeProject(
  project: string,
  { connections, web, backends }: ProjectConnections
): string[] {
  return [
    connections.length === 0
      ? 'This project has no connections.'
      : `This project has: ${describeGrants(connections)}`,
    `The web is ${web ? 'on' : 'off'} for its workers.`,
    ...(connections.length === 0
      ? []
      : [
          `What workers read goes to the models they run on${backends.length === 0 ? '' : `: ${backends.join(', ')}`}.`,
          ...(web
            ? [
                `With the web on, a worker that a text fooled could put what it read in an address. See what went out with: ai-office connection log ${project}`,
                `Code that runs in a sandbox with a network isn't in there. Turn both off with: ai-office connection web ${project} off`,
              ]
            : []),
        ]),
  ];
}

/** Change what a project has, keeping the rest. */
async function change(
  context: CommandContext,
  project: string,
  next: (now: ProjectConnections) => Partial<ProjectConnections>
): Promise<Outcome> {
  const now = await context.client.getProjectsByIdConnections(project);
  const { connections, web } = { ...now, ...next(now) };
  const data = await context.client.putProjectsByIdConnections(project, {
    connections,
    web,
  });
  return { data, text: describeProject(project, data) };
}

async function log(context: CommandContext, project: string): Promise<Outcome> {
  const data = await allPages(query =>
    context.client.getProjectsByIdOutgoing(project, query)
  );
  const what = ({ target, sent }: Outgoing) =>
    `${printable(target)}${sent === undefined ? '' : ` ${printable(JSON.stringify(sent))}`}`;
  return {
    data,
    text:
      data.length === 0
        ? 'Nothing went out since this project had a connection.'
        : table(
            data.map(o => ({
              When: new Date(o.at).toLocaleString(),
              Worker: o.workerId,
              Kind: o.kind,
              What: excerpt(what(o), 200),
            }))
          ),
  };
}

async function removeConnection(
  context: CommandContext,
  id: string
): Promise<Outcome> {
  const { keySource } = await context.client.getConnectionsById(id);
  const data = await context.client.deleteConnectionsById(id);
  if (keySource !== 'sign-in') {
    return {
      data,
      text: chalk.green(
        `Removed ${id}. Withdraw the key at the service too, if nothing else uses it.`
      ),
    };
  }
  const left = await allPages(query => context.client.getConnections(query));
  return {
    data,
    text: [
      chalk.green(`Removed ${id}.`),
      'You can withdraw its access at https://myaccount.google.com/connections',
      ...(left.some(c => c.keySource === 'sign-in')
        ? []
        : [
            'The office still has your Google client. To forget it: ai-office connection forget-google',
          ]),
    ],
  };
}

/** All that a call sends, with nothing hidden in it. */
function describeCall(call: ConnectionCall): string[] {
  return [
    `${chalk.bold(printable(`${call.connection}/${call.tool}`))}: ${call.state}${call.note === undefined ? '' : ` (${printable(call.note)})`}`,
    ...(call.url === undefined ? [] : [`Service: ${printable(call.url)}`]),
    `Worker: ${printable(call.workerName)} (${call.workerId})`,
    `Project: ${printable(call.projectName ?? call.projectId)} (${call.projectId})`,
    `Asked: ${new Date(call.createdAt).toLocaleString()}`,
    call.state === 'waiting' ? 'It will send:' : 'Its arguments:',
    ...visibleJson(call.arguments).split('\n'),
    ...(call.question === undefined
      ? []
      : ['', ...describeQuestion(call, call.question)]),
  ];
}

/** The service's question in its own words, and how to answer it. */
function describeQuestion(
  { id, connection }: ConnectionCall,
  { id: question, text, fields, until }: ServiceQuestion
): string[] {
  const values = fields
    .filter(f => f.required)
    .map(f => ` --set ${printable(f.name)}=<${f.kind}>`);
  return [
    chalk.bold(`${printable(connection)} asks you, in its own words:`),
    ...text.split('\n').map(line => `  ${printable(line)}`),
    ...fields.flatMap(f => [
      `  ${printable(f.name)}: ${printable(f.label)}${f.required ? '' : ' (may be left out)'}`,
      ...(f.hint === undefined ? [] : [`    ${printable(f.hint)}`]),
      ...(f.options ?? []).map(
        o => `    ${printable(o.value)}: ${printable(o.label)}`
      ),
      ...(f.usual === undefined
        ? []
        : [`    It suggests: ${printable(String(f.usual))}`]),
    ]),
    `Answer before ${new Date(until).toLocaleTimeString()}, or the office says no:`,
    `  ai-office connection answer ${id} yes${values.join('')} --question ${question}`,
    `  ai-office connection answer ${id} no --question ${question}`,
  ];
}

async function calls(context: CommandContext): Promise<Outcome> {
  const all = await allPages(query => context.client.getConnectionCalls(query));
  const { project } = context.options;
  const data =
    project === undefined ? all : all.filter(c => c.projectId === project);
  if (data.length === 0) {
    return { data, text: 'No call waits for you.' };
  }
  context.info('See all of one with: ai-office connection call <id>');
  return {
    data,
    text: table(
      data.map(c => ({
        ID: c.id,
        Tool: printable(`${c.connection}/${c.tool}`),
        Worker: printable(c.workerName),
        Project: printable(c.projectName ?? c.projectId),
        State: c.state,
        Asked: new Date(c.createdAt).toLocaleString(),
      }))
    ),
  };
}

function outcomeOf(call: ConnectionCall): string {
  if (call.question !== undefined) {
    return describeQuestion(call, call.question).join('\n');
  }
  const note = call.note === undefined ? '' : ` (${printable(call.note)})`;
  return `${OUTCOMES[call.state] ?? call.state}${note}`;
}

type Values = NonNullable<PostConnectionCallsByIdAnswerBody['values']>;

/** `name=value`, as the kind of its field; a list is given more than once. */
function valuesOf(given: string[], { fields }: ServiceQuestion): Values {
  const values: Values = {};
  for (const pair of given) {
    const at = pair.indexOf('=');
    const name = pair.slice(0, at);
    const text = pair.slice(at + 1);
    const field = fields.find(f => f.name === name);
    if (at < 1 || field === undefined) {
      throw new ValidationError(
        '--set',
        `use name=value, with one of: ${fields.map(f => printable(f.name)).join(', ') || '(nothing is asked for)'}`
      );
    }
    if (field.kind === 'number') {
      if (text.trim() === '' || !Number.isFinite(Number(text))) {
        throw new ValidationError('--set', `${printable(name)} is a number`);
      }
      values[name] = Number(text);
    } else if (field.kind === 'yes-no') {
      if (text !== 'yes' && text !== 'no') {
        throw new ValidationError('--set', `${printable(name)} is yes or no`);
      }
      values[name] = text === 'yes';
    } else if (field.kind === 'choices') {
      const before = values[name];
      values[name] = [...(Array.isArray(before) ? before : []), text];
    } else values[name] = text;
  }
  return values;
}

async function answer(
  context: CommandContext,
  id: string,
  said: string,
  { set = [], question: seen }: { set?: string[]; question?: string }
): Promise<Outcome> {
  const yes = said === 'yes';
  const asked = await context.client.getConnectionCallsById(id);
  const { question, state } = asked;
  if (question === undefined) {
    throw new ConflictError(
      `The service asks nothing now: this call is ${state}`
    );
  }
  const body = {
    question: seen ?? question.id,
    yes,
    ...(yes ? { values: valuesOf(set, question) } : {}),
  };
  const send = async () => {
    const data = await context.client.postConnectionCallsByIdAnswer(id, body);
    return { data, text: outcomeOf(data) };
  };
  // Which question they mean is only sure when they name it, or see it now
  if (!yes || seen !== undefined) return send();
  for (const line of describeCall(asked)) context.info(line);
  return context.ifConfirmed('answer yes', send);
}

async function call(context: CommandContext, id: string): Promise<Outcome> {
  const data = await context.client.getConnectionCallsById(id);
  return { data, text: describeCall(data) };
}

const OUTCOMES: Partial<Record<ConnectionCall['state'], string>> = {
  sent: chalk.green('Sent. The worker has the answer.'),
  failed: chalk.yellow(
    'Sent, and the service says that it failed. The worker has its answer.'
  ),
  unknown: chalk.yellow(
    'No answer came. It may or may not have been done, and it is not tried again: look at the service.'
  ),
};

async function approve(
  context: CommandContext,
  id: string,
  { remember }: { remember?: boolean }
): Promise<Outcome> {
  const waiting = await context.client.getConnectionCallsById(id);
  if (waiting.state !== 'waiting') {
    throw new UsageError(`This call is ${waiting.state}: nothing to approve`);
  }
  for (const line of describeCall(waiting)) context.info(line);
  if (remember === true) {
    context.info(
      chalk.yellow(
        'With --remember, later calls of this tool go out without asking, unseen, in every project with this connection.'
      )
    );
  }
  return context.ifConfirmed(
    remember === true
      ? 'send this, and ask no more for this tool'
      : 'send this',
    async () => {
      const data = await context.client.postConnectionCallsByIdAllow(id, {
        remember,
      });
      return { data, text: outcomeOf(data) };
    }
  );
}

async function refuse(
  context: CommandContext,
  id: string,
  why: string | undefined,
  { remember }: { remember?: boolean }
): Promise<Outcome> {
  const data = await context.client.postConnectionCallsByIdRefuse(id, {
    why,
    remember,
  });
  return {
    data,
    text: `Refused: nothing was sent.${remember === true ? ` ${printable(data.tool)} is off now, for every project.` : ''}`,
  };
}

const CALL = 'The call: see ai-office connection calls';

const ID = 'The connection: see ai-office connection list';
const PROJECT = 'The project or small job';

export function registerConnectionCommands(program: Command, run: Runner) {
  const connection = program
    .command('connection')
    .description(
      'Let workers use a service such as GitHub, through MCP: tools you turn on, in projects you choose'
    );

  signInOptions(
    withKey(
      connection
        .command('add')
        .description('Add a service and read its tools, which are all off')
        .argument(
          '<name>',
          `Ready-made: ${CONNECTION_SERVICE_IDS.join(', ')}. Your own MCP server: a name you choose, with --url`
        )
        .option(
          '--url <address>',
          'The address of your own MCP server; most end in /mcp'
        )
        .option(
          '--local',
          "With --url: it is on the office's computer or your own network, where http:// will do. In WSL, 127.0.0.1 is usually not the Windows around it"
        )
    )
  ).action(run.action(add));

  connection
    .command('list')
    .description('List the connections')
    .action(run.action(list));

  connection
    .command('show')
    .description('Show a connection and its tools, with what a model reads')
    .argument('<name>', ID)
    .argument('[tool]', 'Only this tool; --json has its arguments in full')
    .action(run.action(show));

  connection
    .command('allow')
    .description(
      'Turn tools on: one that says it only reads is used unasked, another asks you first'
    )
    .argument('<name>', ID)
    .argument('[tools...]', 'The tools')
    .option('--reading', 'All that the service says only read')
    .addOption(
      new Option('--ask', 'Ask you before each call').conflicts('withoutAsking')
    )
    .option('--without-asking', 'Let workers use them without asking you')
    .action(run.action(allow));

  connection
    .command('calls')
    .description('List the calls that wait for you')
    .action(run.action(calls));

  connection
    .command('call')
    .description('Show a call of a tool, with all that it sends')
    .argument('<id>', CALL)
    .action(run.action(call));

  connection
    .command('approve')
    .description('Send a call that waits, exactly as shown')
    .argument('<id>', CALL)
    .option('--remember', 'Ask no more for this tool, in any project')
    .action(run.action(approve));

  connection
    .command('refuse')
    .description('Refuse a call that waits; nothing is sent')
    .argument('<id>', CALL)
    .argument('[why]', 'A word for the worker on why')
    .option('--remember', 'Also turn the tool off, for every project')
    .action(run.action(refuse));

  connection
    .command('answer')
    .description('Answer what a service asks you before it does a call')
    .argument('<id>', CALL)
    .addArgument(
      new Argument('<yes|no>', 'Whether it may go on').choices(['yes', 'no'])
    )
    .option(
      '--set <name=value...>',
      'What it asks for, as connection call shows it'
    )
    .option('--question <id>', 'The question you saw, to answer only that one')
    .action(run.action(answer));

  connection
    .command('off')
    .description('Turn tools off, at once and for every project')
    .argument('<name>', ID)
    .argument('<tools...>', 'The tools')
    .action(run.action(off));

  withKey(
    connection
      .command('key')
      .description('Give a connection another key, which is tried first')
      .argument('<name>', ID)
  ).action(run.action(newKey));

  connection
    .command('check')
    .description('Try a connection, and see whether its tools changed')
    .argument('<name>', ID)
    .action(run.action(check));

  connection
    .command('remove')
    .description('Remove a connection and its key')
    .argument('<name>', ID)
    .action(
      run.action((context: CommandContext, id: string) =>
        context.ifConfirmed(`remove the connection ${id} and its key`, () =>
          removeConnection(context, id)
        )
      )
    );

  connection
    .command('project')
    .description('Show which connections a project has')
    .argument('<project>', PROJECT)
    .action(
      run.action(async (context: CommandContext, project: string) => {
        const data = await context.client.getProjectsByIdConnections(project);
        return { data, text: describeProject(project, data) };
      })
    );

  connection
    .command('give')
    .description('Give a project a connection, from the next turn on')
    .argument('<project>', PROJECT)
    .argument('<name>', ID)
    .option(
      '-p, --position <ids...>',
      'Only these positions (default: all workers; a project manager never has any)'
    )
    .action(
      run.action(
        (
          context: CommandContext,
          project: string,
          id: string,
          { position }: { position?: string[] }
        ) =>
          change(context, project, ({ connections }) => ({
            connections: [
              ...connections.filter(c => c.connection !== id),
              {
                connection: id,
                ...(position === undefined ? {} : { positions: position }),
              },
            ],
          }))
      )
    );

  connection
    .command('take')
    .description('Take a connection from a project, at once')
    .argument('<project>', PROJECT)
    .argument('<name>', ID)
    .action(
      run.action((context: CommandContext, project: string, id: string) =>
        change(context, project, ({ connections }) => {
          if (!connections.some(c => c.connection === id)) {
            throw new UsageError(`The project does not have ${id}`);
          }
          return { connections: connections.filter(c => c.connection !== id) };
        })
      )
    );

  connection
    .command('web')
    .description(
      'Turn the web on or off for the workers of a project, also in a sandbox'
    )
    .argument('<project>', PROJECT)
    .argument('<on|off>', 'on or off')
    .action(
      run.action((context: CommandContext, project: string, state: string) => {
        if (state !== 'on' && state !== 'off') {
          throw new UsageError('Say on or off');
        }
        return change(context, project, () => ({ web: state === 'on' }));
      })
    );

  connection
    .command('log')
    .description(
      'Show what workers sent to connections and the web since the project had a connection'
    )
    .argument('<project>', PROJECT)
    .action(run.action(log));

  registerSignInCommands(connection, run);
}
