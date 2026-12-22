import { Command } from 'commander';
import chalk from 'chalk';
import { allPages, ApiClient, Lesson, LessonProposal } from '../api/client';
import { Runner } from '../action';
import { CommandContext } from '../context';
import { UsageError } from '../errors';

async function listLessons(client: ApiClient, project?: string) {
  let maxPerPosition = 0;
  const lessons = await allPages(async page => {
    const found = await client.getLessons({ ...page, project });
    ({ maxPerPosition } = found);
    return found;
  });
  return { lessons, maxPerPosition };
}

const levelText = (lesson: Lesson) =>
  lesson.level === 'project' ? 'project' : 'office';

function line(lesson: Lesson): string {
  const notes = [levelText(lesson), lesson.source].filter(Boolean).join(', ');
  return `${chalk.cyan(lesson.id)}  ${lesson.text}  ${chalk.gray(`(${notes})`)}${
    lesson.used ? '' : chalk.yellow('  not used: past the limit')
  }`;
}

function proposalLines(p: LessonProposal): string[] {
  const about = (label: string, text: string) =>
    `  ${chalk.gray(`${label}:`)} ${text.replace(/\s+/g, ' ')}`;
  return [
    `${chalk.cyan(p.id)}  ${p.position}  ${p.text}`,
    about(`from ${p.taskId} of project ${p.projectId}`, p.review),
    ...(p.replaces === undefined ? [] : [about('changes', p.replaces.text)]),
    ...(p.similar === undefined ? [] : [about('much like', p.similar.text)]),
  ];
}

export function registerLessonCommands(program: Command, run: Runner) {
  const lesson = program
    .command('lesson')
    .description('Work with lessons, what earlier reviews taught a position');

  lesson
    .command('list')
    .description("List the lessons (--project adds a project's own)")
    .option('--position <id>', 'Only those for this position')
    .action(
      run.action(
        async (context: CommandContext, options: { position?: string }) => {
          const { lessons, maxPerPosition } = await listLessons(
            context.client,
            context.options.project
          );
          const shown = lessons.filter(
            l =>
              options.position === undefined || l.position === options.position
          );
          const positions = [...new Set(shown.map(l => l.position))];
          return {
            data: { lessons: shown, maxPerPosition },
            text:
              shown.length === 0
                ? ['No lessons.']
                : positions.flatMap(position => {
                    const own = shown.filter(l => l.position === position);
                    return [
                      chalk.bold(
                        `${position}  ${own.filter(l => l.used).length} of at most ${maxPerPosition}`
                      ),
                      ...own.map(l => `  ${line(l)}`),
                    ];
                  }),
          };
        }
      )
    );

  lesson
    .command('proposals')
    .description(
      'Lessons drafted from reviews; no worker gets one before you approve it'
    )
    .action(
      run.action(async (context: CommandContext) => {
        const { project } = context.options;
        const proposals = await allPages(page =>
          context.client.getLessonsProposals({ ...page, project })
        );
        return {
          data: proposals,
          text:
            proposals.length === 0
              ? ['No lessons were drafted.']
              : proposals.flatMap(proposalLines),
        };
      })
    );

  lesson
    .command('approve')
    .description('Write a drafted lesson, for workers to get with their tasks')
    .argument('<id>', 'Proposal id, from lesson proposals')
    .option('--text <text>', 'Your text, instead of the drafted one')
    .option(
      '--replace <ids...>',
      'Take the place of these lessons (default: the one it changes)'
    )
    .option('--add', 'Take the place of none, also when it changes one')
    .option(
      '--every-project',
      'For the whole office (default: only the project it comes from, or where the lesson is that it replaces)'
    )
    .action(
      run.action(
        async (
          context: CommandContext,
          id: string,
          options: {
            text?: string;
            replace?: string[];
            add?: boolean;
            everyProject?: boolean;
          }
        ) => {
          if (options.add === true && options.replace !== undefined) {
            throw new UsageError('Give --add or --replace, not both.');
          }
          const approved = await context.client.postLessonsProposalsByIdApprove(
            id,
            {
              text: options.text,
              replaces: options.add === true ? [] : options.replace,
              level: options.everyProject === true ? 'user' : undefined,
            }
          );
          return {
            data: approved,
            text: [chalk.green('Approved:'), line(approved)],
          };
        }
      )
    );

  lesson
    .command('reject')
    .description('Turn a drafted lesson down, and ones much like it')
    .argument('<id>', 'Proposal id, from lesson proposals')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const rejected =
          await context.client.postLessonsProposalsByIdReject(id);
        return {
          data: rejected,
          text: [chalk.green('Turned down:'), `  ${rejected.text}`],
        };
      })
    );

  lesson
    .command('add')
    .description("Add a lesson (--project: to that project's own)")
    .argument('<position>', 'Position it is for, such as coder')
    .argument('<text>', 'The lesson, in one line')
    .option(
      '--replace <id>',
      'Take the place of this lesson, as when the position is full'
    )
    .action(
      run.action(
        async (
          context: CommandContext,
          position: string,
          text: string,
          options: { replace?: string }
        ) => {
          const added = await context.client.postLessons(
            {
              position,
              text,
              ...(options.replace === undefined
                ? {}
                : { replaces: [options.replace] }),
            },
            { project: context.options.project }
          );
          return { data: added, text: [chalk.green('Added:'), line(added)] };
        }
      )
    );

  lesson
    .command('edit')
    .description('Change the text of a lesson, which gives it another id')
    .argument('<id>', 'Lesson id')
    .argument('<text>', 'The new text, in one line')
    .action(
      run.action(async (context: CommandContext, id: string, text: string) => {
        const edited = await context.client.patchLessonsById(
          id,
          { text },
          { project: context.options.project }
        );
        return { data: edited, text: [chalk.green('Changed:'), line(edited)] };
      })
    );

  lesson
    .command('merge')
    .description('Make one lesson of several for the same position')
    .argument('<ids...>', 'Lesson ids, two or more')
    .requiredOption('--text <text>', 'The text of the one lesson')
    .action(
      run.action(
        async (
          context: CommandContext,
          ids: string[],
          options: { text: string }
        ) => {
          if (new Set(ids).size < 2) {
            throw new UsageError('Name two or more lessons to merge.');
          }
          const { project } = context.options;
          const { lessons } = await listLessons(context.client, project);
          const first = lessons.find(l => l.id === ids[0]);
          if (first === undefined) {
            throw new UsageError(
              `There is no lesson ${ids[0]}. See: ai-office lesson list`
            );
          }
          const merged = await context.client.postLessons(
            { position: first.position, text: options.text, replaces: ids },
            // The office's own are merged in the office's list
            { project: first.level === 'project' ? project : undefined }
          );
          return {
            data: merged,
            text: [chalk.green(`Merged ${ids.length} into:`), line(merged)],
          };
        }
      )
    );

  lesson
    .command('remove')
    .description('Remove a lesson; the event log keeps its text')
    .argument('<id>', 'Lesson id')
    .action(
      run.action(async (context: CommandContext, id: string) => {
        const gone = await context.client.deleteLessonsById(id, {
          project: context.options.project,
        });
        return { data: gone, text: [chalk.green('Removed:'), line(gone)] };
      })
    );
}
