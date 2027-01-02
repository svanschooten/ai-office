import { withAttach, withAttached, type AttachOptions } from './attach';
import { typedCheckpoint, WHEN } from './checkpoint';
import { Command } from 'commander';
import chalk from 'chalk';
import { ApiClient, ApiRequestError, allPages, Project } from '../api/client';
import type { ProjectAnswers } from '@svanschooten/ai-office-contract';
import { readManifest } from '@svanschooten/ai-office-core/project-document';
import { TEXT_RULE_WORDS } from '@svanschooten/ai-office-core/text-rule';
import { shownQuestions } from '@svanschooten/ai-office-core/project-questions';
import { ConflictError } from '@svanschooten/ai-office-core/errors';
import { Outcome, Runner } from '../action';
import { budgetOf, budgetOptions, positive, spendLines } from '../budget';
import { CommandContext } from '../context';
import { EXIT, UsageError } from '../errors';
import { printable, table } from '../format';
import { withOfficeFiles } from '../office-files';
import { compareFolder, moveHint } from '../project-folder';
import { proposalLines } from './approve-team';
import {
  describeTextRule,
  outsideOf,
  textRuleOf,
  withOutside,
  type OutsideOptions,
} from './outside';
import { onDaemon } from './folder';
import { registerProjectResults } from './project-results';
import { describeWorker } from './worker';

export const listProjects = (client: ApiClient) =>
  allPages(query => client.getProjects(query));

function summary(project: Project): string[] {
  return [
    chalk.bold(
      `${project.kind === 'job' ? 'Small job' : 'Project'}: ${project.name ?? 'Unnamed'}`
    ),
    `ID: ${project.id}`,
    `Status: ${chalk.cyan(project.status)}${project.acceptedAt === undefined ? '' : ` (accepted ${project.acceptedAt})`}`,
    `Directory: ${project.rootDirectory}`,
    `Created: ${project.createdAt}`,
    `Updated: ${project.updatedAt}`,
    '',
    chalk.blue('Description:'),
    project.description,
    ...(project.attached === undefined
      ? []
      : ['', `Files: ${printable(project.attached.join(', '))}`]),
  ];
}

/** Questions by the number `project answer` takes, each with its answer. */
function questionLines(questions: ProjectAnswers['questions']): string[] {
  return questions.flatMap(({ question, kind, answer, dismissed }, i) => [
    `${i + 1}. ${kind === 'ambiguity' ? 'Unclear: ' : ''}${question}`,
    ...(answer !== undefined
      ? answer.split('\n').map(line => `   ${line}`)
      : dismissed
        ? ['   Dismissed']
        : [chalk.yellow('   Not answered yet')]),
  ]);
}

/** The question of a project that `project questions` gives a number. */
async function numbered(
  context: CommandContext,
  projectId: string,
  number: string
): Promise<ProjectAnswers['questions'][number]> {
  const { questions } = await context.client.getProjectsByIdAnswers(projectId);
  const asked = /^\d+$/.test(number)
    ? questions[Number(number) - 1]
    : undefined;
  if (asked === undefined) {
    throw new UsageError(
      questions.length === 0
        ? 'The CEO has no questions about this project.'
        : `Give the number of a question, from 1 to ${questions.length}: see ai-office project questions`
    );
  }
  return asked;
}

function details(project: Project): string[] {
  const questions = shownQuestions(project);
  return [
    ...(project.details === undefined
      ? []
      : ['', chalk.blue('CEO Analysis Details:'), project.details]),
    ...(questions.length === 0
      ? []
      : ['', chalk.blue('CEO Questions:'), ...questionLines(questions)]),
    ...(project.teamId === undefined ? [] : ['', `Team: ${project.teamId}`]),
    ...(project.draftLessons === undefined
      ? []
      : ['', `Drafts lessons: ${project.draftLessons ? 'yes' : 'no'}`]),
    ...(project.withoutMemory === true
      ? ['', 'It is left out of what the office remembers of you.']
      : []),
    ...describeTextRule(project.textRule).flatMap(line => ['', `${line}.`]),
    ...(project.withoutSignOff === true
      ? ['', 'Commits of its work have no sign-off.']
      : []),
  ];
}

function checkpointCount(value: string): number {
  const count = Number(value);
  if (
    value.trim() === '' ||
    !Number.isInteger(count) ||
    count < 0 ||
    count > 20
  ) {
    throw new UsageError('Give a number of checkpoints from 0 to 20');
  }
  return count;
}

async function submit(
  context: CommandContext,
  attached: AttachOptions,
  body: Parameters<ApiClient['postProjects']>[0]
): Promise<Outcome> {
  const created = await withAttached(
    context,
    attached,
    { for: 'project' },
    files =>
      withOfficeFiles(context, body.rootDirectory, accepted =>
        context.client.postProjects({ ...body, ...accepted, files })
      )
  );
  if (created === undefined) {
    return { data: { cancelled: true }, text: 'No project was created.' };
  }
  context.info(
    'The CEO is analyzing your project and proposing a team. Follow it with: ai-office project status'
  );
  return {
    data: created,
    text: [
      chalk.green(`Project created: ${created.projectId}`),
      chalk.blue(`Project document: ${created.projectUrl}`),
    ],
  };
}

async function unhide(
  context: CommandContext,
  file: string,
  id: string | undefined
): Promise<Outcome> {
  const projectId = await context.requireProject(id);
  const { files } = await context.client.getProjectsByIdHidden(projectId);
  const found =
    files.find(one => one.target === file) ??
    files.find(one => one.link === file);
  if (found === undefined) {
    throw new UsageError(
      `${file} is not on the list: see ai-office project hidden ${projectId}`
    );
  }
  const name = printable(found.target);
  context.info(
    `${name} is hidden because ${printable(found.link)} led to it, and may hold keys. Workers of project ${projectId} can then read and change it, and what they read goes to their model.`
  );
  return context.ifConfirmed(`let the workers read ${name} again`, async () => {
    const rest = await context.client.deleteProjectsByIdHidden(projectId, {
      target: found.target,
    });
    return {
      data: rest.files,
      text: chalk.green(
        `${name} is off the list. If a link with a hidden name still leads to it, it stays hidden.`
      ),
    };
  });
}

/** Give a project the folder that its user moved or copied it to. */
async function move(
  context: CommandContext,
  folder: string,
  id: string | undefined
): Promise<Outcome> {
  const projectId = await context.requireProject(id);
  const rootDirectory = onDaemon(context, folder);
  const before = (await context.client.getProjectsById(projectId))
    .rootDirectory;
  const moved = await withOfficeFiles(context, rootDirectory, accepted =>
    context.client.patchProjectsById(projectId, { rootDirectory, ...accepted })
  );
  if (moved === undefined) {
    return { data: { cancelled: true }, text: 'Nothing was changed.' };
  }
  // It is moved: not being able to look is no reason to fail
  const found = await context.client
    .getFolders({ path: moved.rootDirectory })
    .catch(() => undefined);
  const holdsIt = found === undefined || found.holds === projectId;
  return {
    data: moved,
    text: [
      chalk.green(
        `The folder of project ${projectId} is now ${printable(moved.rootDirectory)}`
      ),
      ...(holdsIt
        ? []
        : [
            chalk.yellow(
              `It doesn't hold this project's .ai-office yet. The office moves no files: copy yours there, with .ai-office${before === undefined ? '' : ` from ${printable(before)}`}, before you go on.`
            ),
          ]),
      ...(moved.status === 'paused'
        ? [`Go on with it: ai-office project resume ${projectId}`]
        : []),
    ],
  };
}

/** Ask for a change, once the user has seen what it may cost. */
async function change(
  context: CommandContext,
  given: string,
  id: string | undefined,
  { tokens, cost }: { tokens?: number; cost?: number }
): Promise<Outcome> {
  const projectId = await context.requireProject(id);
  const text = await context.text(given);
  const found = await context.client.getProjectsById(projectId);
  if (found.status !== 'completed') {
    const until =
      found.kind === 'job'
        ? `tell its worker: ai-office job continue ${projectId} "<your message>"`
        : `tell its manager: ai-office message send pm:${projectId} "<your message>"`;
    throw new ConflictError(
      `The ${found.kind ?? 'project'} is ${found.status}: you can ask for a change once it is completed. Until then, ${until}`
    );
  }
  const usage = await context.client.getUsage({ project: projectId });
  for (const line of spendLines(usage)) context.info(line);
  const limits = [
    ...(cost === undefined ? [] : [`$${cost}`]),
    ...(tokens === undefined ? [] : [`${tokens} tokens`]),
  ].join(' and ');
  const { limit } = usage.budget ?? {};
  const limited = limit?.tokens !== undefined || limit?.cost !== undefined;
  context.info(
    limits !== ''
      ? `The change may use ${limits} more.`
      : limited
        ? 'The change may use what is left of the budget. Give it more with --cost or --tokens.'
        : 'There is no limit to what the change may use. Set one with --cost or --tokens.'
  );
  return context.ifConfirmed(
    `have the ${found.kind === 'job' ? 'worker' : 'team'} of ${found.name ?? projectId} go on with this change`,
    async () => {
      const data = await context.client.postProjectsByIdChange(projectId, {
        change: text,
        ...(limits === '' ? {} : { more: { tokens, cost } }),
      });
      const office = await context.client
        .getOfficeStatus()
        .catch(() => undefined);
      const waits =
        office?.scheduler.queuedProjects.includes(projectId) === true;
      return {
        data,
        text:
          data.project.status === 'paused'
            ? [
                chalk.yellow(
                  `The change is on the board as ${data.taskId}, but the project has no project manager any more. Approve a new one: ai-office inbox list`
                ),
              ]
            : [
                chalk.green(
                  `${waits ? 'The team goes on once another team is done: as many as may (max_concurrent_teams) are at work now.' : 'The team goes on.'} The change is on the board as ${data.taskId}.`
                ),
                `Follow it with: ai-office task show ${data.taskId}`,
              ],
      };
    }
  );
}

/** Why a project stays paused when all are resumed; without one the user did it. */
const STAYS_PAUSED: Record<
  NonNullable<Project['pauseReason']> | 'user',
  string
> = {
  user: 'you paused it',
  budget: 'its budget ran out',
  project_manager: 'it has no project manager',
  restored: 'the office was restored from a backup',
  office_folder: "its folder reaches the office's own",
  text_rule: 'a model may not get its text',
  recovered_after_crash: 'the office stopped unexpectedly',
};

/** Resume the projects that a stop or crash of the office paused, no others. */
async function resumeAll(context: CommandContext): Promise<Outcome> {
  const named = ({ id, name }: Project) => `${name ?? 'Unnamed'} (${id})`;
  const paused = (await listProjects(context.client)).filter(
    p => p.status === 'paused'
  );
  const wanted = paused.filter(p => p.pauseReason === 'recovered_after_crash');
  const left = paused
    .filter(p => !wanted.includes(p))
    .map(p => ({ ...p, why: STAYS_PAUSED[p.pauseReason ?? 'user'] }));
  const stays = left.map(p => `Stays paused: ${named(p)}, as ${p.why}.`);
  const leftData = left.map(({ id, name, why }) => ({ id, name, why }));
  if (wanted.length === 0) {
    return {
      data: { resumed: [], left: leftData, failed: [] },
      text: [
        'No project was paused by a stop or crash of the office.',
        ...stays,
      ],
    };
  }
  const them = wanted.length === 1 ? 'project' : `${wanted.length} projects`;
  return context.ifConfirmed(
    `resume ${them}, which use their models again: ${wanted.map(named).join(', ')}`,
    async () => {
      const resumed: { id: string; name?: string | undefined }[] = [];
      const failed: { id: string; name?: string | undefined; error: string }[] =
        [];
      for (const { id, name } of wanted) {
        try {
          await context.client.postProjectsByIdResume(id);
          resumed.push({ id, name });
        } catch (error) {
          // It says why; the others can go on
          if (!(error instanceof ApiRequestError)) throw error;
          failed.push({ id, name, error: error.message });
        }
      }
      return {
        data: { resumed, left: leftData, failed },
        text: [
          ...resumed.map(p =>
            chalk.green(`Resumed: ${p.name ?? 'Unnamed'} (${p.id}).`)
          ),
          ...failed.map(p =>
            chalk.red(
              `Not resumed: ${p.name ?? 'Unnamed'} (${p.id}): ${p.error}`
            )
          ),
          ...stays,
        ],
        ...(failed.length === 0 ? {} : { exitCode: EXIT.conflict }),
      };
    }
  );
}

/** `project <verb> [id]` that does one thing to the project. */
const ACTIONS = [
  [
    'pause',
    'Pause a project',
    'paused',
    (c: ApiClient, id: string) => c.postProjectsByIdPause(id),
  ],
  [
    'resume',
    'Resume a paused project',
    'resumed',
    (c: ApiClient, id: string) => c.postProjectsByIdResume(id),
  ],
  [
    're-evaluate',
    'Ask the CEO to analyse the project again',
    're-evaluation started',
    (c: ApiClient, id: string) => c.postProjectsByIdReEvaluate(id),
  ],
  [
    'cancel',
    'Call off a project for good: work stops, workers leave, files and history stay',
    'cancelled',
    (c: ApiClient, id: string) => c.postProjectsByIdCancel(id),
  ],
  [
    'accept',
    'Accept the result of a completed project',
    'accepted',
    (c: ApiClient, id: string) => c.postProjectsByIdAccept(id),
  ],
  [
    'archive',
    'Archive a project that has ended: workers are terminated, history kept',
    'archived',
    (c: ApiClient, id: string) => c.postProjectsByIdArchive(id),
  ],
  [
    'delete',
    'Delete a project',
    'deleted',
    (c: ApiClient, id: string) => c.deleteProjectsById(id),
  ],
] as const;

const ID_ARGUMENT = 'Project ID (default: --project or the current folder)';

export function registerProjectCommands(program: Command, run: Runner) {
  const project = program.command('project').description('Manage projects');

  const create = run.action(
    async (
      context: CommandContext,
      description: string,
      options: {
        name?: string;
        dir?: string;
        /** False for none, also not the default ones. */
        checkpoint?: string[] | false;
        maxCheckpoints?: number;
        /** False to leave out what the office remembers. */
        memory: boolean;
      } & OutsideOptions &
        AttachOptions
    ) => {
      const checkpoints =
        options.checkpoint === false
          ? []
          : options.checkpoint?.map(typedCheckpoint);
      const rootDirectory =
        options.dir === undefined
          ? context.environment.cwd
          : onDaemon(context, options.dir);
      // A remote daemon's folders are not ours to look into
      if (context.client.isLocal) {
        const existing = await readManifest(rootDirectory);
        const known = (await listProjects(context.client)).find(
          p => p.id === existing?.id
        );
        if (known !== undefined && known.status !== 'archived') {
          const folder = known.rootDirectory;
          const compared =
            folder === undefined
              ? 'other'
              : await compareFolder(folder, rootDirectory);
          const moved =
            compared === 'missing'
              ? ` If the project's folder was moved here, ${moveHint(known.id, known.status, rootDirectory)}.`
              : '';
          // Never say to archive or delete a project of another folder
          throw new ConflictError(
            compared === 'same'
              ? `${rootDirectory} already holds project ${known.id} (${known.status}). Archive or delete it first.`
              : `${rootDirectory}/.ai-office/project.json names project ${known.id}, whose folder is ${printable(folder ?? 'not set')}. If this folder is a copy, or you want a new project here, remove that file.${moved}`
          );
        }
      }
      return submit(context, options, {
        description,
        name: options.name,
        rootDirectory,
        checkpoints,
        maxCheckpoints: options.maxCheckpoints,
        ...outsideOf(options),
        ...(options.memory ? {} : { withoutMemory: true }),
      });
    }
  );
  // `init` is the former name, kept for one release
  for (const [name, hidden] of [
    ['create', false],
    ['init', true],
  ] as const) {
    const command = withOutside(
      project
        .command(name, { hidden })
        .description('Submit a new project, by default in the current folder')
        .argument('<description>', 'Project description')
        .option('-n, --name <name>', 'Project name')
        .option(
          '-d, --dir <folder>',
          "The project's folder, on the daemon's machine (default: this one)"
        )
        .option(
          '--checkpoint <when>',
          `Where you want to look before the work goes on, in place of your default; more than once for more: ${WHEN}`,
          (when: string, others: string[] | undefined) => [
            ...(others ?? []),
            when,
          ]
        )
        .option('--no-checkpoint', 'Start with none, also not your default')
        .option(
          '--max-checkpoints <number>',
          'The most its plan may propose, in place of the setting',
          checkpointCount
        )
        .option('--no-memory', 'Leave out what the office remembers of you')
    );
    withAttach(command).action(create);
  }

  project
    .command('status')
    .description('Show the status of a project')
    .argument('[id]', ID_ARGUMENT)
    .action(
      run.action(async (context: CommandContext, id: string | undefined) => {
        const found = await context.client.getProjectsById(
          await context.requireProject(id)
        );
        return {
          data: found,
          text: [
            ...summary(found),
            ...(found.status === 'proposed'
              ? [
                  '',
                  chalk.yellow(
                    `A team has been proposed. Approve it with: ai-office approve team ${found.id}`
                  ),
                ]
              : []),
            ...(found.status === 'completed' && found.acceptedAt === undefined
              ? [
                  '',
                  chalk.yellow(
                    `It is completed. Accept the result with: ai-office project accept ${found.id}, or have something changed: ai-office project change "<what to change>" ${found.id}`
                  ),
                ]
              : []),
          ],
        };
      })
    );

  project
    .command('list')
    .description('List all projects')
    .action(
      run.action(async (context: CommandContext) => {
        const projects = await listProjects(context.client);
        return {
          data: projects,
          text:
            projects.length === 0
              ? 'No projects found.'
              : table(
                  projects.map(p => ({
                    ID: p.id,
                    Name: p.name ?? 'Unnamed',
                    Kind: p.kind ?? 'project',
                    Status:
                      p.acceptedAt === undefined
                        ? p.status
                        : `${p.status} (accepted)`,
                    Updated: p.updatedAt,
                  }))
                ),
        };
      })
    );

  registerProjectResults(project, run);

  project
    .command('show')
    .description('Show a project in full, with what it has spent')
    .argument('[id]', ID_ARGUMENT)
    .action(
      run.action(async (context: CommandContext, id: string | undefined) => {
        const projectId = await context.requireProject(id);
        const found = await context.client.getProjectsById(projectId);
        const usage = await context.client.getUsage({ project: projectId });
        return {
          data: { ...found, usage },
          text: [
            ...summary(found),
            ...details(found),
            '',
            chalk.blue('Usage:'),
            ...spendLines(usage),
          ],
        };
      })
    );

  for (const [verb, description, done, act] of ACTIONS) {
    const command = project
      .command(verb)
      .description(description)
      .argument('[id]', ID_ARGUMENT)
      .action(
        run.action(
          async (
            context: CommandContext,
            id: string | undefined,
            { all }: { all?: boolean }
          ) => {
            if (all === true) {
              if (id !== undefined) {
                throw new UsageError('Give either a project or --all');
              }
              return resumeAll(context);
            }
            const projectId = await context.requireProject(id);
            const perform = async () => ({
              data: await act(context.client, projectId),
              text: chalk.green(`Project ${projectId} ${done}.`),
            });
            if (verb !== 'delete' && verb !== 'cancel') return perform();
            const { name, status } =
              await context.client.getProjectsById(projectId);
            return context.ifConfirmed(
              `${verb} project ${name ?? projectId} (${status})`,
              perform
            );
          }
        )
      );
    if (verb === 'resume') {
      command.option(
        '--all',
        'Every project that a stop or crash of the office paused; not those you paused, or that a budget or a restore did'
      );
    }
  }

  project
    .command('change')
    .description('Ask for a change in a completed project, which then goes on')
    .argument('<change>', 'What to change, or - to read it from stdin')
    .argument('[id]', ID_ARGUMENT)
    .option(
      '--tokens <number>',
      'Tokens it may use, on top of what the project used',
      positive
    )
    .option(
      '--cost <dollars>',
      'What it may cost, on top of what the project cost',
      positive
    )
    .action(run.action(change));

  project
    .command('move')
    .description(
      "Say where a project's folder is, after you moved or copied it there yourself; pause the project first"
    )
    .argument('<folder>', "The folder, on the daemon's machine")
    .argument('[id]', ID_ARGUMENT)
    .action(run.action(move));

  project
    .command('hidden')
    .description(
      'The files that stay hidden from workers because a link with a hidden name, such as .env, led to them'
    )
    .argument('[id]', ID_ARGUMENT)
    .action(
      run.action(async (context: CommandContext, id: string | undefined) => {
        const { files } = await context.client.getProjectsByIdHidden(
          await context.requireProject(id)
        );
        return {
          data: files,
          text:
            files.length === 0
              ? 'No file is hidden for a link that led to it.'
              : files.map(
                  ({ link, target }) =>
                    `${printable(target)} (link: ${printable(link)})`
                ),
        };
      })
    );

  project
    .command('unhide')
    .description(
      'Let workers read and change such a file again; remove the link to it first'
    )
    .argument('<file>', 'The file, or the link, as `project hidden` names it')
    .argument('[id]', ID_ARGUMENT)
    .action(run.action(unhide));

  project
    .command('workers')
    .description('Everyone who worked on a project, also who left')
    .argument('[id]', ID_ARGUMENT)
    .action(
      run.action(async (context: CommandContext, id: string | undefined) => {
        const projectId = await context.requireProject(id);
        const workers = await allPages(query =>
          context.client.getProjectsByIdWorkers(projectId, query)
        );
        return {
          data: workers,
          text:
            workers.length === 0
              ? 'Nobody has worked on this project yet.'
              : workers.map(describeWorker),
        };
      })
    );

  // To look only: `approve` shows them too, and then asks
  project
    .command('team')
    .description('Show the team proposed for a project, or the one it has')
    .argument('[id]', ID_ARGUMENT)
    .action(
      run.action(async (context: CommandContext, id: string | undefined) => {
        const data = await context.client.getProjectsByIdTeamProposal(
          await context.requireProject(id)
        );
        return { data, text: proposalLines(data) };
      })
    );

  project
    .command('plan')
    .description('Show the plan of a project')
    .argument('[id]', ID_ARGUMENT)
    .action(
      run.action(async (context: CommandContext, id: string | undefined) => {
        const data = await context.client.getProjectsByIdPlan(
          await context.requireProject(id)
        );
        return { data, text: data.empty ? 'There is no plan yet.' : data.plan };
      })
    );

  project
    .command('questions')
    .description(
      'Show what the CEO asks or finds unclear about a project, and your answers'
    )
    .argument('[id]', ID_ARGUMENT)
    .action(
      run.action(async (context: CommandContext, id: string | undefined) => {
        const data = await context.client.getProjectsByIdAnswers(
          await context.requireProject(id)
        );
        return {
          data,
          text: [
            ...(data.questions.length === 0
              ? ['The CEO has no questions.']
              : questionLines(data.questions)),
            ...(data.notes === ''
              ? []
              : ['', chalk.blue('Written down in project.md:'), data.notes]),
          ],
        };
      })
    );

  const answering = project
    .command('answer')
    .description('Answer a question about a project, or change the answer')
    .argument('<number>', 'Which one, as `project questions` numbers them')
    .argument('[text]', 'The answer, or - to read it from stdin')
    .argument('[id]', ID_ARGUMENT);
  withAttach(answering).action(
    run.action(
      async (
        context: CommandContext,
        number: string,
        text: string | undefined,
        id: string | undefined,
        options: AttachOptions
      ) => {
        const projectId = await context.requireProject(id);
        const asked = await numbered(context, projectId, number);
        const answer = await context.text(text);
        const data = await withAttached(
          context,
          options,
          { for: 'answer', project: projectId },
          files =>
            context.client.postProjectsByIdAnswers(projectId, {
              question: asked.question,
              answer,
              files,
            })
        );
        if (data.status === 'proposed') {
          context.info(
            'The project manager gets it once you approve the team. If it changes who is needed, have the project analyzed again first: ai-office project re-evaluate'
          );
        }
        if (data.status === 'awaiting_plan_approval') {
          context.info(
            'The project manager is told, but leaves the plan you are asked to approve as it is. If your answer changes it, reject it: ai-office reject plan --reason "<what to change>"'
          );
        }
        return {
          data,
          text: chalk.green(`Answered: ${asked.question}`),
        };
      }
    )
  );

  project
    .command('dismiss')
    .description('Leave something the CEO finds unclear to the team')
    .argument('<number>', 'Which one, as `project questions` numbers them')
    .argument('[id]', ID_ARGUMENT)
    .action(
      run.action(
        async (
          context: CommandContext,
          number: string,
          id: string | undefined
        ) => {
          const projectId = await context.requireProject(id);
          const { question, kind } = await numbered(context, projectId, number);
          if (kind !== 'ambiguity') {
            throw new UsageError(
              'Only what the CEO finds unclear can be dismissed; answer a question, or leave it.'
            );
          }
          return {
            data: await context.client.postProjectsByIdDismissAmbiguity(
              projectId,
              { ambiguity: question }
            ),
            text: chalk.green(`Dismissed: ${question}`),
          };
        }
      )
    );

  project
    .command('checkpoints')
    .description('Say how many checkpoints its plan may propose')
    .argument(
      '<number>',
      'The most, 0 for none, or default for the setting of the office'
    )
    .argument('[id]', ID_ARGUMENT)
    .action(
      run.action(
        async (
          context: CommandContext,
          number: string,
          id: string | undefined
        ) => {
          const maxCheckpoints =
            number === 'default' ? null : checkpointCount(number);
          const data = await context.client.patchProjectsById(
            await context.requireProject(id),
            { maxCheckpoints }
          );
          return {
            data,
            text: chalk.green(
              maxCheckpoints === null
                ? 'It follows the office: checkpoints.max_proposed in config.yaml, 2 at first.'
                : `Its plan may propose ${maxCheckpoints === 0 ? 'no checkpoints' : `${maxCheckpoints} at most`}. Your own don't count.`
            ),
          };
        }
      )
    );

  project
    .command('lessons')
    .description('Say whether lessons are drafted from its reviews')
    .argument('<choice>', 'on, off, or default for the setting of the office')
    .argument('[id]', ID_ARGUMENT)
    .action(
      run.action(
        async (
          context: CommandContext,
          choice: string,
          id: string | undefined
        ) => {
          if (choice !== 'on' && choice !== 'off' && choice !== 'default') {
            throw new UsageError('Say on, off or default.');
          }
          const projectId = await context.requireProject(id);
          const data = await context.client.patchProjectsById(projectId, {
            draftLessons: choice === 'default' ? null : choice === 'on',
          });
          const text = {
            on: 'Lessons are drafted from its reviews once it is completed, for you to approve.',
            off: 'No lessons are drafted from it.',
            default:
              'It follows the office: lessons.enabled in config.yaml, off by default.',
          }[choice];
          return { data, text: chalk.green(text) };
        }
      )
    );

  project
    .command('memory')
    .description('Say whether it gets what the office remembers of you')
    .argument('<choice>', 'on or off')
    .argument('[id]', ID_ARGUMENT)
    .action(
      run.action(
        async (
          context: CommandContext,
          choice: string,
          id: string | undefined
        ) => {
          if (choice !== 'on' && choice !== 'off') {
            throw new UsageError('Say on or off.');
          }
          const projectId = await context.requireProject(id);
          const data = await context.client.patchProjectsById(projectId, {
            withoutMemory: choice === 'off',
          });
          return {
            data,
            text: chalk.green(
              choice === 'on'
                ? 'From their next turn on, its workers get what the office remembers of you.'
                : 'From their next turn on, its workers get nothing of what the office remembers of you.'
            ),
          };
        }
      )
    );

  project
    .command('text')
    .description('Say which models may get its text')
    .argument(
      '<where>',
      'anywhere, private (local models and those marked private) or local'
    )
    .argument('[id]', ID_ARGUMENT)
    .option('--new', 'What new projects, small jobs and routines get')
    .action(
      run.action(
        async (
          context: CommandContext,
          where: string,
          id: string | undefined,
          options: { new?: boolean }
        ) => {
          const textRule = textRuleOf(where);
          if (options.new === true) {
            if (id !== undefined) {
              throw new UsageError('Give either a project or --new');
            }
            await context.client.patchSettings({
              privacy: { text_rule: textRule },
            });
            return {
              data: { textRule },
              text: chalk.green(
                `The text of new projects may go to ${TEXT_RULE_WORDS[textRule]}. Those you have stay as they are.`
              ),
            };
          }
          const projectId = await context.requireProject(id);
          const data = await context.client.patchProjectsById(projectId, {
            textRule,
          });
          return {
            data,
            text: [
              chalk.green(
                `From now on, its text may go to ${TEXT_RULE_WORDS[textRule]}.`
              ),
              ...(data.status === 'paused' && data.pauseReason === 'text_rule'
                ? [
                    chalk.yellow(
                      'It is paused, as the model of somebody at work on it is another. What to do is in your inbox: ai-office inbox list'
                    ),
                  ]
                : []),
              ...(textRule === 'anywhere'
                ? []
                : [
                    'This is about models. What its workers get from the web and from connections is apart: ai-office connection project',
                  ]),
            ],
          };
        }
      )
    );

  budgetOptions(
    project
      .command('budget')
      .description('Change what a project may spend')
      .argument('[id]', ID_ARGUMENT)
  ).action(
    run.action(
      async (
        context: CommandContext,
        id: string | undefined,
        options: Record<string, unknown>
      ) => {
        const projectId = await context.requireProject(id);
        const budget = budgetOf(options);
        if (budget === undefined) {
          throw new UsageError('Give --tokens, --cost or --worker-tokens');
        }
        const data = await context.client.putProjectsByIdBudget(
          projectId,
          budget
        );
        return {
          data,
          text: chalk.green(`Budget of project ${projectId} changed.`),
        };
      }
    )
  );
}
