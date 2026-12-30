import { Command, Option } from 'commander';
import * as yaml from 'yaml';
import chalk from 'chalk';
import type {
  McpConnection as Connection,
  McpTool as ConnectionTool,
  Outgoing,
  ProjectConnections,
} from '@svanschooten/ai-office-contract';
import {
  CONNECTION_SERVICES,
  CONNECTION_SERVICE_IDS,
} from '@svanschooten/ai-office-core/connections';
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
    `  ${chalk.bold(printable(tool.name))} (${CLAIMS[tool.claim]}): ${STATES[tool.state]}`,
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
      `Give the address of "${id}" with --url; without it the office knows ${CONNECTION_SERVICE_IDS.join(' and ')}`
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
      `${known.name} needs a key. ${known.keyAdvice} Here: ${known.keysUrl} Then: ai-office connection add ${id} --api-key -`
    );
  }
  const data = await context.client.postConnections({
    id,
    ...(options.url === undefined ? { service } : { url: options.url }),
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
        ? 'No connections. Add one with: ai-office connection add github --api-key -'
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

async function allow(
  context: CommandContext,
  id: string,
  names: string[],
  { reading }: { reading?: boolean }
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
  for (const line of chosen.flatMap(describeTool)) context.info(line);
  const unsure = chosen.filter(t => t.claim !== 'reads');
  if (unsure.length > 0) {
    context.info(
      `${unsure.map(t => printable(t.name)).join(', ')}: the service doesn't say that it only reads. Workers use a tool that is on without asking you, so turn it on only if you know that it changes and sends nothing.`
    );
  }
  return context.ifConfirmed(
    `let workers use ${chosen.length === 1 ? 'this tool' : `these ${chosen.length} tools`} of ${id} without asking`,
    async () => {
      const data = await context.client.putConnectionsByIdTools(id, {
        tools: chosen.map(({ name, version }) => ({ name, version, on: true })),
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

const ID = 'The connection: see ai-office connection list';
const PROJECT = 'The project or small job';

export function registerConnectionCommands(program: Command, run: Runner) {
  const connection = program
    .command('connection')
    .description(
      'Let workers read from a service such as GitHub, through MCP: tools you turn on, in projects you choose'
    );

  signInOptions(
    withKey(
      connection
        .command('add')
        .description('Add a service and read its tools, which are all off')
        .argument(
          '<name>',
          `${CONNECTION_SERVICE_IDS.join(', ')}, or a name of your own with --url`
        )
        .option('--url <address>', 'The address of an MCP server')
        .option(
          '--local',
          "Allow an address of the office's computer or your own network"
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
    .description('Turn on tools that only read; workers use them unasked')
    .argument('<name>', ID)
    .argument('[tools...]', 'The tools')
    .option('--reading', 'All that the service says only read')
    .action(run.action(allow));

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
