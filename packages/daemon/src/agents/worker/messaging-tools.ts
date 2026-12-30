/**
 * The tools every worker has to talk with the office: ask and notify other
 * workers, answer and mark its mail, keep notes, submit a plan and ask the
 * user. The worker grants them always; positions don't list them.
 */
import * as fs from 'fs';
import { z } from 'zod';
import { createTool } from '@mastra/core/tools';
import { AIOfficeError } from '@svanschooten/ai-office-core/errors';
import { resolveRef, shortId } from '@svanschooten/ai-office-core/ids';
import {
  assertWriteAllowed,
  resolveInside,
  writeFileGuarded,
} from '@svanschooten/ai-office-core/fs-guard';
import { Logger } from '@svanschooten/ai-office-core/logger';
import {
  hasPlan,
  ParsedDocument,
  ProjectDocument,
} from '@svanschooten/ai-office-core/project-document';
import type {
  Address,
  MessageIntent,
  StoredMessage,
} from '@svanschooten/ai-office-core/message';
import type { AskedQuestion } from '../../runtime/turn-runner';
import { notesPath } from '../../runtime/worker-notes';
import {
  decideNote,
  howToDecide,
  type Decision,
  type TurnState,
} from './turn-state';

/** What the messaging tools ask of the worker they belong to. */
export interface MessagingToolsContext {
  /** The worker's configuration as it is now: a reload replaces it. */
  config(): {
    id: string;
    name: string;
    root_directory: string;
  };
  /** The running turn, if any. */
  turn(): TurnState | null;
  /** The team the worker was briefed on; empty when it was not. */
  teamMembers(): ReadonlyArray<{ id: string; name: string; position: string }>;
  /** Send a message from this worker. */
  post(fields: {
    to: Address;
    intent: MessageIntent;
    subject: string;
    markdown: string;
    replyTo?: string | undefined;
    projectId?: string | undefined;
  }): Promise<string>;
  /** Where a question goes: one worker, the least busy of several. */
  pickRecipient(target: string): Promise<Address>;
  /** The address a model means by a worker id, name, position or `pm`. */
  addressOf(target: string): Address;
  /** Questions this worker waits for a reply to. */
  waits(): Promise<readonly AskedQuestion[]>;
  /** Questions to the user that are still open. */
  openQuestions(): Promise<readonly StoredMessage[]>;
  /** A message this worker received, by id. */
  received(id: string): Promise<StoredMessage | undefined>;
  /** The board news among `ids` whose task still waits for a decision. */
  undecided(ids: readonly string[]): Promise<Map<string, Decision>>;
  /** A message is dealt with: by this turn, or else in the store. */
  markDealtWith(messageId: string): Promise<void>;
  /** The last note sent to each address, to refuse saying it again. */
  lastNotes: Map<string, string>;
  /** Questions already put to the user, normalised. */
  askedQuestions: Set<string>;
}

/** The messaging tools, each built only when the worker is given it. */
export function createMessagingTools(ctx: MessagingToolsContext) {
  return {
    ask_worker: () => askWorkerTool(ctx),
    notify_worker: () => notifyWorkerTool(ctx),
    respond: () => respondTool(ctx),
    mark_handled: () => markHandledTool(ctx),
    write_note: () => writeNoteTool(ctx),
    submit_plan: () => submitPlanTool(ctx),
    ask_user: () => userQuestionTool(ctx),
  };
}

/**
 * Create ask_worker tool: send the question and end the turn. The reply
 * comes in a later turn, together with the task the question was for.
 */
function askWorkerTool(ctx: MessagingToolsContext) {
  return createTool({
    id: 'ask_worker',
    description:
      'Ask another worker (by ID, name or position), your project manager ("pm") or the CEO a question. This does NOT wait: the question is sent and your turn should end. The reply arrives in a later turn, together with the task you asked it for. Use it only when you cannot go on without the answer.',
    inputSchema: z.object({
      workerId: z
        .string()
        .describe(
          'ID, name or position of the worker to ask, or "pm" or "ceo"'
        ),
      message: z.string().describe('The question'),
    }),
    outputSchema: z.object({
      response: z.string(),
    }),
    execute: async ({ workerId, message: text }) => {
      const teamMembers = ctx.teamMembers();
      if (
        teamMembers.length > 0 &&
        workerId !== 'ceo' &&
        workerId !== 'pm' &&
        !workerId.startsWith('pm:')
      ) {
        const bare = workerId.replace(/^worker:/, '');
        const known = teamMembers.some(
          m => m.id === bare || m.position === bare || m.name === bare
        );
        if (!known) {
          return {
            response: `Error: Worker or position '${workerId}' not found in your team. Your team members are: ${teamMembers.map(m => `${m.name} (${m.position})`).join(', ')}.`,
          };
        }
      }

      const to = await ctx.pickRecipient(workerId);
      // A second question before the first is answered only adds noise
      const open = [...(await ctx.waits()), ...(ctx.turn()?.asked ?? [])].find(
        wait => wait.peer === to
      );
      if (open !== undefined) {
        return {
          response: `You already asked ${to} (message ${open.requestId}) and its reply will wake you. Don't ask again: end your turn, or go on with other work.`,
        };
      }
      const requestId = await ctx.post({
        to,
        intent: 'request',
        // Not 'Question': that is a question for the user (ask_user)
        subject: `Question from ${ctx.config().name}`,
        markdown: text,
      });
      ctx.turn()?.asked.push({ requestId, peer: to });
      Logger.info(`Worker ${ctx.config().name} asked ${to}`, { requestId });

      return {
        response: `Question sent to ${to} as message ${requestId}. End your turn now with a short note of where you are; the reply will come in a later turn.`,
      };
    },
  });
}

/**
 * Create notify_worker tool
 */
function notifyWorkerTool(ctx: MessagingToolsContext) {
  return createTool({
    id: 'notify_worker',
    description:
      'Send a non-blocking status update to another worker of your project, your project manager ("pm") or the CEO ("ceo"). Use this ONLY when you complete a task or have essential info to share. Do NOT expect a response.',
    inputSchema: z.object({
      workerId: z.string().describe('ID of the worker to notify'),
      message: z.string().describe('Message for the worker'),
    }),
    outputSchema: z.object({
      success: z.boolean(),
    }),
    execute: async ({ workerId, message: text }) => {
      const toAddress = workerId === 'ceo' ? 'ceo' : ctx.addressOf(workerId);
      const said = text.replace(/\s+/g, ' ').trim();
      if (ctx.lastNotes.get(toAddress) === said) {
        throw new AIOfficeError(
          `You already sent ${workerId} exactly this. Don't repeat it: they are told about task changes by the board.`
        );
      }
      ctx.lastNotes.set(toAddress, said);

      try {
        await ctx.post({
          to: toAddress,
          intent: 'inform',
          subject: 'Note',
          markdown: text,
        });
      } catch (error) {
        // Not sent: it may be tried again
        ctx.lastNotes.delete(toAddress);
        throw error;
      }

      return { success: true };
    },
  });
}

/**
 * Create respond tool
 */
function respondTool(ctx: MessagingToolsContext) {
  return createTool({
    id: 'respond',
    description:
      'Respond to a specific message from your inbox. A reply needs no answer.',
    inputSchema: z.object({
      messageId: z
        .string()
        .describe(
          'The message ID from your inbox (e.g. 7bd2f35f), not a worker or task ID'
        ),
      response: z.string().min(1).describe('Your response message'),
    }),
    outputSchema: z.object({
      success: z.boolean(),
      message: z.string(),
    }),
    execute: async ({ messageId: ref, response }) => {
      const turn = ctx.turn();
      // The turn's own mail first: a short id an older message shares
      // still names the one in front of the model
      const inTurn =
        turn === null
          ? undefined
          : resolveRef(
              [
                ...turn.mail,
                ...(turn.taskId === undefined ? [] : [turn.taskId]),
              ],
              ref
            );
      const originalMessage = await ctx.received(inTurn ?? ref);

      if (!originalMessage) {
        throw new Error(`Message ${ref} not found in inbox`);
      }
      const messageId = originalMessage.id;
      // Thanks for thanks: replies to replies loop between two agents. Not
      // an error, which costs a step to recover from: it is dealt with.
      if (originalMessage.intent === 'response') {
        await ctx.markDealtWith(messageId);
        return {
          success: true,
          message: `Not sent: message ${ref} is itself a reply and needs no answer. It is marked handled.`,
        };
      }

      // A submission is answered by deciding on its task; a reply leaves
      // the worker unable to hand it in again
      const waiting = await ctx.undecided([messageId]);
      if (waiting.size > 0) {
        const decision = [...waiting.values()][0]!;
        throw new AIOfficeError(
          decision.waitsIn === 'review'
            ? `Not sent: answer a submission by deciding on ${decision.taskId}. Accept it with task_update status 'done', or send it back with status 'ready' and your feedback as the note, which reaches its owner.`
            : `Not sent: answer a blocked task by deciding on it. ${howToDecide(decision)}`
        );
      }

      Logger.info(`Worker ${ctx.config().name} is responding to ${messageId}`);

      await ctx.post({
        to: originalMessage.from,
        intent: 'response',
        subject: `Re: ${originalMessage.subject}`,
        markdown: response,
        replyTo: messageId,
        projectId: originalMessage.projectId,
      });

      turn?.responded.add(messageId);
      await ctx.markDealtWith(messageId);

      return {
        success: true,
        message: 'Response sent successfully',
      };
    },
  });
}

/**
 * Create write_note tool: long-term memory outside the prompt, in
 * `.ai-office/notes/<worker>.md` (indexed with the project's wiki).
 */
function writeNoteTool(ctx: MessagingToolsContext) {
  return createTool({
    id: 'write_note',
    description:
      'Save a note to your long-term notes file (.ai-office/notes/<your worker id>.md in the project). Use it for facts and decisions you will need later; your conversation history is summarised and trimmed over time.',
    inputSchema: z.object({
      note: z.string().min(1).describe('The note, in markdown'),
    }),
    outputSchema: z.object({
      path: z.string(),
    }),
    execute: async ({ note }) => {
      const config = ctx.config();
      const root = config.root_directory;
      const rel = notesPath(config.id);
      // Code in the sandbox can't write here, but the folder may predate
      // that: never follow a link out of the project
      const file = resolveInside(root, rel);
      const entry = `\n## ${new Date().toISOString()}\n\n${note.trim()}\n`;
      assertWriteAllowed(
        root,
        file,
        Buffer.byteLength(entry) +
          (fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0),
        undefined
      );
      writeFileGuarded(root, file, entry, { append: true });
      return { path: rel };
    },
  });
}

/**
 * Create mark_handled tool
 */
function markHandledTool(ctx: MessagingToolsContext) {
  return createTool({
    id: 'mark_handled',
    description:
      'Leave messages for a later turn: list only the ones you dealt with, and the rest come back. Without this call every message in your inbox counts as handled when your turn ends.',
    inputSchema: z.object({
      messageIds: z
        .array(z.string())
        .describe('IDs of the messages you have dealt with'),
    }),
    outputSchema: z.object({
      handled: z.array(z.string()),
      unknown: z.array(z.string()),
      note: z.string().optional(),
    }),
    execute: async ({ messageIds: refs }) => {
      const turn = ctx.turn();
      if (turn === null) return { handled: [], unknown: refs };
      turn.marked = true;
      const ids = new Map(refs.map(ref => [ref, resolveRef(turn.mail, ref)]));
      const known = [...ids.values()].filter(
        (id): id is string => id !== undefined
      );
      const waiting = await ctx.undecided(known);
      const handled = known.filter(id => !waiting.has(id));
      for (const id of handled) turn.handled.add(id);
      return {
        handled: handled.map(shortId),
        unknown: refs.filter(ref => ids.get(ref) === undefined),
        ...(waiting.size === 0 ? {} : { note: decideNote(waiting) }),
      };
    },
  });
}

/**
 * Create submit_plan tool
 */
function submitPlanTool(ctx: MessagingToolsContext) {
  return createTool({
    id: 'submit_plan',
    description:
      'Submit the completed project plan for user approval. Use this when the Plan section of the project document is ready.',
    inputSchema: z.object({
      planSummary: z
        .string()
        .describe('A brief summary of the plan you are submitting'),
    }),
    outputSchema: z.object({
      success: z.boolean(),
      message: z.string(),
    }),
    execute: async ({ planSummary }) => {
      Logger.info(`Worker ${ctx.config().name} is submitting plan`, {
        planSummary,
      });

      // The user is asked to approve what the document says. A model may
      // write the plan and submit it in one step, whose tools run at once
      const document = new ProjectDocument(ctx.config().root_directory);
      const text = (await document.readLatest()) ?? '';
      if (!hasPlan(new ParsedDocument(text).get('Plan'))) {
        return {
          success: false,
          message:
            "Not submitted: the Plan section of the project document has no plan yet. Write the whole plan with manage_project_doc, action 'update_plan', then call submit_plan again.",
        };
      }

      await ctx.post({
        to: 'ceo',
        intent: 'request',
        subject: 'Submit Plan',
        markdown: `I have completed the project plan. Summary: ${planSummary}. Please review it for approval.`,
      });

      return {
        success: true,
        message:
          'Plan submitted to CEO for user approval. The project status will be updated to awaiting_plan_approval.',
      };
    },
  });
}

/**
 * Create ask_user tool
 */
function userQuestionTool(ctx: MessagingToolsContext) {
  return createTool({
    id: 'ask_user',
    description:
      'Ask the user a question when you need clarification or approval that you cannot decide yourself. You can have one question open at a time; the answer will appear in your inbox.',
    inputSchema: z.object({
      question: z.string().describe('The question for the user'),
    }),
    outputSchema: z.object({
      success: z.boolean(),
      message: z.string(),
    }),
    execute: async ({ question }) => {
      Logger.info(`Worker ${ctx.config().name} is asking user a question`, {
        question,
      });

      // Check if this question was already asked recently to avoid loops
      const normalizedQuestion = question.toLowerCase().trim();
      if (ctx.askedQuestions.has(normalizedQuestion)) {
        return {
          success: true,
          message:
            'You already sent this question to the user. Please wait for a response or proceed with other tasks.',
        };
      }

      // One question at a time: a small model rewords the one it asked
      // and sends it again while the user hasn't answered yet
      const open = (await ctx.openQuestions())[0];
      if (open !== undefined) {
        return {
          success: false,
          message: `Not sent: the user hasn't answered your question ${shortId(open.id)} yet ("${clip(open.markdown, 80)}"). The answer will reach your inbox. Until then, decide what you can yourself, or end your turn.`,
        };
      }

      ctx.askedQuestions.add(normalizedQuestion);

      await ctx.post({
        to: 'ceo',
        intent: 'request',
        subject: 'Question',
        markdown: question,
      });

      return {
        success: true,
        message:
          'Question sent to user. You will receive an answer in your message queue.',
      };
    },
  });
}

/** `text` on one line, cut to `max` characters. */
function clip(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}
