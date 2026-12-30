/**
 * The task board tools: planning for project managers, reporting for
 * workers. The role grants them.
 */

import { z } from 'zod';
import { createTool } from '@mastra/core/tools';
import {
  MAX_CHECK_BOUNCES,
  changedScripts,
  failedChecks,
  renderChecks,
} from '@svanschooten/ai-office-core/checks';
import { AIOfficeError } from '@svanschooten/ai-office-core/errors';
import {
  Task,
  TaskActor,
  TaskBoard,
  noteForModel,
  renderBoard,
} from '@svanschooten/ai-office-core/tasks';
import type {
  MessageRenderer,
  MessageTemplateSet,
} from '@svanschooten/ai-office-core/message-templates';
import { fieldsSchema, textFields } from './message-fields';
import {
  newMarkId,
  wrapExternal,
} from '@svanschooten/ai-office-core/external-content';

export interface TaskToolsContext {
  config: {
    id: string;
    name: string;
    current_project?: string | undefined;
  };
  board(): TaskBoard | undefined;
  templates: MessageRenderer;
  /** The position's own message templates. */
  own?: MessageTemplateSet | undefined;
  /** Whether this turn read the file. */
  hasRead?(file: string): boolean;
  /** Failed checks gave the turn its task back. */
  sentBack?(): void;
  /** The task of each of its calls that waits for the user. */
  waitingCalls?(): Promise<(string | undefined)[]>;
}

const taskId = z.string().min(1).describe('Task id, e.g. T3');

/** A task as a tool answers with it. */
function describe(task: Task): string {
  const lines = [
    `${task.id} [${task.status}] ${task.title}`,
    task.owner === undefined ? 'Owner: nobody' : `Owner: ${task.owner}`,
    ...(task.dependsOn.length === 0
      ? []
      : [`Depends on: ${task.dependsOn.join(', ')}`]),
    task.description,
    `Definition of done: ${task.definitionOfDone}`,
    ...(task.checks === undefined
      ? []
      : [`Checks on hand-in: ${task.checks.join(', ') || 'none'}`]),
    ...(task.note === undefined ? [] : [`Note: ${noteForModel(task)}`]),
  ];
  return lines.filter(line => line !== '').join('\n');
}

/** Said to a reviewer who can't send the task back again. */
const LAST_REVIEW =
  "\n\nThis task was sent back before and can't be again: accept it with status 'done', or cancel it and tell the user with escalate.";

/** The files a submitted task wrote, for its reviewer. */
function filesLine(files: readonly string[]): string {
  return files.length === 0
    ? ''
    : `\n\nFiles written for this task: ${files.join(', ')}. Read them before you accept it.`;
}

/** Said to an owner whose task failed its checks. */
function notHandedIn(task: Task): string {
  const { results = [], bounces = 0 } = task.checkRun ?? {};
  const left = MAX_CHECK_BOUNCES - bounces;
  const found = results.filter(r => r.outcome === 'failed');
  return (
    `${task.id} is not handed in: its checks ran, and failed.\n\n${renderChecks(found, { marked: true })}${changedScripts(found)}\n\n` +
    `Fix what they show, then call task_submit again. ` +
    (left > 0
      ? `If you can't, or it isn't your task to make what they look at, say so with task_block: your project manager can take a check off the task.`
      : `This was the last time it comes back to you: if it fails again, your project manager gets it as it is.`)
  );
}

export function createTaskTools(ctx: TaskToolsContext) {
  const use = (): { board: TaskBoard; actor: TaskActor } => {
    const board = ctx.board();
    const projectId = ctx.config.current_project;
    if (board === undefined || projectId === undefined) {
      throw new AIOfficeError('There is no task board for this worker');
    }
    return { board, actor: { workerId: ctx.config.id, projectId } };
  };
  const answer = z.object({ result: z.string() });
  const done = async (task: Promise<Task>) => ({
    result: describe(await task),
  });
  /** With what the user's checkpoints mean for it. */
  const noted = async (made: Promise<Task>) => {
    const task = await made;
    const { board } = use();
    const note = await board.checkpoints?.noteOn(task.projectId, task.id);
    return {
      result: [describe(task), note ?? ''].filter(p => p !== '').join('\n\n'),
    };
  };

  return {
    checkpoint_propose: () =>
      createTool({
        id: 'checkpoint_propose',
        description:
          'Propose checkpoints with your plan: moments where the user looks at the work before it goes on. The user keeps, changes or drops them when approving the plan. Calling it again replaces what you proposed.',
        inputSchema: z.object({
          checkpoints: z.array(
            z.object({
              when: z
                .string()
                .min(1)
                .max(1000)
                .describe(
                  "'design', 'milestones' (each of them), 'result', or when it comes in a few words, such as 'the outline of the report is ready'"
                ),
              reason: z
                .string()
                .min(1)
                .max(1000)
                .describe('What the user will look at, and why then'),
            })
          ),
        }),
        outputSchema: answer,
        execute: async ({ checkpoints: proposed }) => {
          const { board, actor } = use();
          if (board.checkpoints === undefined) {
            throw new AIOfficeError('This project has no checkpoints');
          }
          const made = await board.checkpoints.propose(actor, proposed);
          return {
            result:
              made.length === 0
                ? 'You propose no checkpoints.'
                : `Proposed: ${made.map(c => `${c.id} (${c.text})`).join(', ')}. The user sees them with the plan.`,
          };
        },
      }),

    checkpoint_place: () =>
      createTool({
        id: 'checkpoint_place',
        description:
          'Say which tasks must be finished for a checkpoint: a moment where the user wants to look at the work. The office asks the user once those are done. Until the user answers, no other task starts, except those in meanwhile.',
        inputSchema: z.object({
          checkpoint: z.string().min(1).describe('Its id, such as C1'),
          after: z
            .array(taskId)
            .default([])
            .describe(
              'The tasks that make what the user wants to look at. Those they depend on come along by themselves'
            ),
          meanwhile: z
            .array(taskId)
            .optional()
            .describe(
              "Tasks that can go on before the answer, as it can't change them. The user sees them; leave it out when unsure"
            ),
          comes_after: z
            .string()
            .optional()
            .describe(
              'Only for one that comes later in the work than another checkpoint: the id of that one, such as C1. You can name its tasks later then'
            ),
        }),
        outputSchema: answer,
        execute: async ({ checkpoint, after, meanwhile, comes_after }) => {
          const { board, actor } = use();
          if (board.checkpoints === undefined) {
            throw new AIOfficeError('This project has no checkpoints');
          }
          const placed = await board.checkpoints.place(
            actor,
            checkpoint,
            after,
            meanwhile ?? [],
            comes_after
          );
          if (placed.after.length === 0) {
            return {
              result: `${placed.id} comes after ${placed.comesAfter}: you are asked for its tasks once the user has answered that one.`,
            };
          }
          return {
            result: `${placed.id} comes after ${placed.after.join(', ')}. ${
              placed.holds.length === 0
                ? 'No task waits for it yet; any you make later will.'
                : `These wait for the user's answer: ${placed.holds.join(', ')}.`
            }`,
          };
        },
      }),

    task_create: () =>
      createTool({
        id: 'task_create',
        description:
          'Add a task to the board. It becomes ready once the tasks it depends on are finished, and an assigned ready task is sent to its owner when the project is executing.',
        inputSchema: z.object({
          title: z.string().min(1),
          description: z.string().describe('What to do, in markdown'),
          definition_of_done: z
            .string()
            .min(1)
            .describe('How to tell that it is finished'),
          depends_on: z
            .array(z.string())
            .optional()
            .describe(
              'Ids of the tasks that must be done first: those that make what this one builds on, tests or reviews'
            ),
          owner: z.string().optional().describe('Worker id or name'),
          workstream: z.string().optional(),
          checks: z
            .array(z.string())
            .optional()
            .describe(
              'Leave out: every check runs when it is handed in. Only for a task that can\'t pass one yet: the ids of those it can, or ["none"]'
            ),
        }),
        outputSchema: answer,
        execute: async input => {
          const { board, actor } = use();
          return noted(
            board.create(actor, {
              title: input.title,
              description: input.description,
              definitionOfDone: input.definition_of_done,
              dependsOn: input.depends_on,
              owner: input.owner,
              workstream: input.workstream,
              checks: input.checks,
            })
          );
        },
      }),

    task_assign: () =>
      createTool({
        id: 'task_assign',
        description:
          'Assign a task to a worker. Give each worker at most one active task at a time.',
        inputSchema: z.object({
          task_id: taskId,
          owner: z.string().min(1).describe('Worker id or name'),
        }),
        outputSchema: answer,
        execute: async ({ task_id, owner }) => {
          const { board, actor } = use();
          return done(board.assign(actor, task_id, owner));
        },
      }),

    task_update: () =>
      createTool({
        id: 'task_update',
        description:
          "Change a task. Status 'done' accepts it (only when its definition of done is met), 'ready' sends it back to its owner (say why in note), 'cancelled' drops it; with any of these the task's title, description and definition of done stay as they are, and your review goes in note. Accepted tasks stay done, and a task with its owner comes back to you when it is submitted or blocked.",
        inputSchema: z.object({
          task_id: taskId,
          status: z.enum(['todo', 'ready', 'done', 'cancelled']).optional(),
          title: z.string().optional(),
          description: z.string().optional(),
          definition_of_done: z.string().optional(),
          depends_on: z.array(z.string()).optional(),
          checks: z
            .array(z.string())
            .optional()
            .describe(
              'Only to judge it by other checks from now on: their ids, or ["none"] for a task that makes nothing they look at'
            ),
          note: z.string().optional(),
        }),
        outputSchema: answer,
        execute: async (
          { task_id, definition_of_done, depends_on, ...rest },
          context?: { abortSignal?: AbortSignal | undefined }
        ) => {
          const { board, actor } = use();
          // Deciding on a task again, as a small model does when it has lost
          // track: say so, rather than answer as if it had worked
          const { status } = rest;
          if (status === 'done' || status === 'cancelled') {
            const task = (await board.list(actor.projectId)).find(
              t => t.id === task_id
            );
            if (task?.status === status) {
              return {
                result: `${task.id} was already ${status}: nothing changed. A ${status} task needs nothing more; task_list shows what still waits for you.`,
              };
            }
          }
          if (status === 'done') {
            const files = board.writtenFor(actor.projectId, task_id);
            const hasRead = ctx.hasRead;
            if (
              hasRead !== undefined &&
              files.length > 0 &&
              !files.some(file => hasRead(file))
            ) {
              throw new AIOfficeError(
                `Check the work before you accept it: read ${files.join(', ')} with read_file and compare it with the definition of done. Then accept it, or send it back with status 'ready' and a note.`
              );
            }
          }
          return done(
            board.update(
              actor,
              task_id,
              {
                ...rest,
                definitionOfDone: definition_of_done,
                dependsOn: depends_on,
              },
              context?.abortSignal
            )
          );
        },
      }),

    task_list: () =>
      createTool({
        id: 'task_list',
        description: "The project's task board.",
        inputSchema: z.object({}),
        outputSchema: answer,
        execute: async () => {
          const { board, actor } = use();
          return { result: renderBoard(await board.list(actor.projectId)) };
        },
      }),

    task_list_mine: () =>
      createTool({
        id: 'task_list_mine',
        description: 'The tasks assigned to you.',
        inputSchema: z.object({}),
        outputSchema: answer,
        execute: async () => {
          const { board, actor } = use();
          const tasks = await board.mine(actor);
          return {
            result:
              tasks.map(describe).join('\n\n') || 'You have no tasks assigned.',
          };
        },
      }),

    task_start: () =>
      createTool({
        id: 'task_start',
        description: 'Say that you begin working on your task.',
        inputSchema: z.object({ task_id: taskId }),
        outputSchema: answer,
        execute: async ({ task_id }) => {
          const { board, actor } = use();
          return done(board.start(actor, task_id));
        },
      }),

    task_block: () =>
      createTool({
        id: 'task_block',
        description:
          "Say that you can't go on with your task, and why. Your project manager is told.",
        inputSchema: z.object({ task_id: taskId, reason: z.string().min(1) }),
        outputSchema: answer,
        execute: async (
          { task_id, reason },
          context?: { abortSignal?: AbortSignal | undefined }
        ) => {
          const { board, actor } = use();
          return done(
            board.block(actor, task_id, reason, context?.abortSignal)
          );
        },
      }),

    task_submit: () =>
      createTool({
        id: 'task_submit',
        description:
          'Hand in a task that meets its definition of done. Your project manager reviews it.',
        inputSchema: fieldsSchema(
          ctx.templates.fields('task_submission', ctx.own),
          { summary: 'What you delivered and where it is' },
          { first: { task_id: taskId }, nonEmpty: ['summary'] }
        ),
        outputSchema: answer,
        execute: async (
          input,
          context?: { abortSignal?: AbortSignal | undefined }
        ) => {
          const { board, actor } = use();
          const { task_id: id = '', ...fields } = textFields(input);
          // Handing in can end the project, and the call would never be sent
          if ((await ctx.waitingCalls?.())?.includes(id) === true) {
            throw new AIOfficeError(
              'Not handed in: a call you made for this task still waits for the user. Its outcome comes to you as a message; hand in after that. End your turn if there is nothing else to do.'
            );
          }
          const task = await board.submit(
            actor,
            id,
            fields['summary'] ?? '',
            {
              fields,
              render: task =>
                ctx.templates.render(
                  'task_submission',
                  {
                    ...said(fields, `worker:${ctx.config.id}`),
                    taskId: task.id,
                    title: task.title,
                    definitionOfDone: task.definitionOfDone,
                    name: ctx.config.name,
                    projectId: task.projectId,
                  },
                  ctx.own
                ) +
                filesLine(board.writtenFor(task.projectId, task.id)) +
                // With failed checks, the board says what is left to do
                (board.maySendBack(task.projectId, task.id) ||
                failedChecks(task.checkRun).length > 0
                  ? ''
                  : LAST_REVIEW),
            },
            context?.abortSignal
          );
          // An error, so that the turn doesn't count it as handed in
          if (task.status === 'in_progress') {
            ctx.sentBack?.();
            throw new AIOfficeError(notHandedIn(task));
          }
          return { result: describe(task) };
        },
      }),
  };
}

/**
 * What a worker wrote in a hand-in, marked as material for its reviewer
 * (ADR-024): one id for all of its fields. Empty fields stay empty.
 */
function said(
  fields: Record<string, string>,
  from: string
): Record<string, string> {
  const id = newMarkId();
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      value.trim() === '' ? value : wrapExternal(value, 'worker', from, id),
    ])
  );
}
