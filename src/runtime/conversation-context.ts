import type {
  ConversationEntry,
  ConversationRepository,
  ThreadSummary,
} from '../store/repositories/conversations';
import { Logger } from '../core/logger';

/** A message as the model sees it. */
export interface ContextMessage {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * Fold `entries` into `previous` (the summary so far, if any). Returns the
 * new summary.
 */
export type Summarize = (
  previous: string | undefined,
  entries: readonly ConversationEntry[]
) => Promise<string>;

export interface ConversationContextOptions {
  /** Most conversation messages in a prompt (`limits.max_context_messages`). */
  maxMessages: number;
  /** A summary is cut to this length. */
  maxSummaryChars: number;
  /** Without it, older messages are simply left out. */
  summarize?: Summarize | undefined;
}

export const DEFAULT_MAX_SUMMARY_CHARS = 4000;

/**
 * Builds a bounded prompt for one thread of a worker's conversation: the
 * rolling summary of what came before, then the last N messages of the
 * thread, then the new input. The system prompt and tools are the stable
 * prefix the model is set up with, so provider-side prompt caching applies.
 *
 * Once a thread has more than N messages past its summary, the older ones
 * are folded into the summary in the background.
 */
export class ConversationContext {
  private readonly running = new Map<string, Promise<void>>();

  constructor(
    private readonly conversations: ConversationRepository,
    private readonly options: ConversationContextOptions
  ) {}

  /** The prompt for a turn in `threadId`, ending with `input`. */
  async build(
    workerId: string,
    threadId: string,
    input: string
  ): Promise<ContextMessage[]> {
    const summary = await this.conversations.summary(workerId, threadId);
    const recent = await this.conversations.after(
      workerId,
      threadId,
      summary?.throughSeq ?? 0,
      this.options.maxMessages
    );
    return buildContext(summary?.summary, recent, input);
  }

  /**
   * Summarise the thread in the background if it outgrew its window.
   * Never throws; a failed summary is tried again after the next turn.
   */
  maybeSummarize(workerId: string, threadId: string): void {
    const summarize = this.options.summarize;
    if (summarize === undefined) return;
    const key = `${workerId}\u0000${threadId}`;
    if (this.running.has(key)) return;
    const job = this.summarizeThread(workerId, threadId, summarize)
      .catch((error: unknown) => {
        Logger.warn(`Could not summarise thread ${threadId}`, {
          workerId,
          error: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => this.running.delete(key));
    this.running.set(key, job);
  }

  /** Resolves once no summary is being made. */
  async idle(): Promise<void> {
    while (this.running.size > 0) {
      await Promise.all(this.running.values());
    }
  }

  private async summarizeThread(
    workerId: string,
    threadId: string,
    summarize: Summarize
  ): Promise<void> {
    const previous = await this.conversations.summary(workerId, threadId);
    const since = previous?.throughSeq ?? 0;
    const count = await this.conversations.countAfter(
      workerId,
      threadId,
      since
    );
    const excess = count - this.options.maxMessages;
    if (excess <= 0) return;

    const pending = await this.conversations.after(workerId, threadId, since);
    const fold = pending.slice(0, excess);
    const text = await summarize(previous?.summary, fold);
    const next: ThreadSummary = {
      summary: clip(text.trim(), this.options.maxSummaryChars),
      throughSeq: fold[fold.length - 1]!.seq,
    };
    await this.conversations.saveSummary(workerId, threadId, next);
  }
}

/** Summary first, then the recent messages, then the new input. */
export function buildContext(
  summary: string | undefined,
  recent: readonly ConversationEntry[],
  input: string
): ContextMessage[] {
  const messages: ContextMessage[] = [];
  if (summary !== undefined && summary !== '') {
    messages.push({
      role: 'user',
      content: `Summary of earlier work in this thread:\n\n${summary}`,
    });
  }
  for (const entry of recent) {
    messages.push({
      role: entry.role === 'assistant' ? 'assistant' : 'user',
      content: entry.content,
    });
  }
  messages.push({ role: 'user', content: input });
  return messages;
}

/** The instructions for a summarising model call. */
export function summaryPrompt(
  previous: string | undefined,
  entries: readonly ConversationEntry[]
): string {
  const transcript = entries
    .map(e => `${e.role.toUpperCase()}: ${e.content}`)
    .join('\n\n');
  return [
    "Update the running summary of a worker's conversation. Keep decisions, facts, " +
      'open questions and the state of the work; drop chatter. Write at most 300 words.',
    '',
    '## Summary so far',
    previous ?? '(none)',
    '',
    '## New messages',
    transcript,
  ].join('\n');
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
