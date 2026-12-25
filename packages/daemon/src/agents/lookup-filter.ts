import type {
  ProcessLLMRequestArgs,
  ProcessLLMRequestResult,
  Processor,
} from '@mastra/core/processors';

type Prompt = ProcessLLMRequestArgs['prompt'];

/** Tools that only look something up: the agent can call them again. */
export const LOOKUP_TOOLS: readonly string[] = [
  'read_file',
  'list_files',
  'search_wiki',
  'task_list',
  'task_list_mine',
  'web_search',
  'web_browse',
];

/** How many of the latest steps with lookups keep their results. */
const KEEP_LOOKUP_STEPS = 2;

/**
 * A result shorter than this stays: clearing it saves little, and every
 * change to the middle of the prompt makes a local backend reprocess what
 * follows it (its KV cache is reused only up to the first change).
 */
const MIN_CLEARED_CHARS = 400;

/**
 * On a server with a large context and a prompt cache, lookups are cleared in
 * batches of this many characters, about 25,000 tokens. Between two batches
 * the prompt only grows, so all that was sent before is read from the cache.
 */
const BATCH_CHARS = 100_000;

/**
 * And a batch goes only when this many later lookups stay. A model that opens
 * one file per step otherwise forgets the first while it reads the rest, and
 * starts over until the turn ends.
 */
const KEEP_LOOKUPS = 20;

/**
 * Or when the later lookups come to this many characters, about 75,000
 * tokens: twenty whole files can be more than a model has room for.
 */
const MAX_KEPT_CHARS = 300_000;

/** What an image counts for: its tokens, not the letters it is sent as. */
const IMAGE_CHARS = 8_000;

/** What the model reads in place of a cleared result. */
export const CLEARED =
  'Result cleared to save room. Call the tool again if you need it.';

/**
 * Tool-result clearing: the results of lookups older than the last few
 * steps that made one are replaced with a short note in what a model call
 * is sent. The call stays, with its arguments, so the model can see what it
 * already looked at. What the agent changed stays in full, and the stored
 * conversation is not changed.
 *
 * `steps` keeps the last few steps, for local models with little room.
 * `batches` keeps far more, for OpenAI's own server.
 */
export class LookupFilter implements Processor<'lookup-filter'> {
  readonly id = 'lookup-filter';
  readonly name = 'LookupFilter';

  constructor(private readonly clear: 'steps' | 'batches' = 'steps') {}

  processLLMRequest({
    prompt,
  }: ProcessLLMRequestArgs): ProcessLLMRequestResult | undefined {
    const cleared =
      this.clear === 'batches' ? clearableBatches(prompt) : clearable(prompt);
    if (cleared.size === 0) return undefined;
    return {
      prompt: prompt.map(message => {
        if (message.role !== 'tool') return message;
        if (!message.content.some(part => cleared.has(part.toolCallId))) {
          return message;
        }
        return {
          ...message,
          content: message.content.map(part =>
            cleared.has(part.toolCallId)
              ? { ...part, output: { type: 'text' as const, value: CLEARED } }
              : part
          ),
        };
      }) as Prompt,
    };
  }
}

/**
 * How many of the latest tool uses Anthropic's API keeps. It counts single
 * calls, not steps, and may clear a result the model hasn't read yet: this
 * must be well above the calls a model makes in one step.
 */
const KEEP_TOOL_USES = 20;

/**
 * The same for Anthropic's own API, which clears the results itself. Its
 * models tie each thinking block to all that was sent before it, and refuse
 * the block once the office changed any of that. Clearing breaks the prompt
 * cache, so it waits until there is enough to clear.
 */
export function clearedByAnthropic(tools: readonly string[]) {
  return {
    anthropic: {
      contextManagement: {
        edits: [
          {
            type: 'clear_tool_uses_20250919' as const,
            trigger: { type: 'input_tokens' as const, value: 30_000 },
            keep: { type: 'tool_uses' as const, value: KEEP_TOOL_USES },
            clearAtLeast: { type: 'input_tokens' as const, value: 5_000 },
            excludeTools: tools.filter(name => !LOOKUP_TOOLS.includes(name)),
          },
        ],
      },
    },
  };
}

/** The calls whose results are cleared from this prompt. */
function clearable(prompt: Prompt): Set<string> {
  // Steps that looked something up, in order: an assistant message each
  const steps: string[][] = [];
  for (const message of prompt) {
    if (message.role !== 'assistant') continue;
    const lookups = message.content
      .filter(part => part.type === 'tool-call')
      .filter(part => LOOKUP_TOOLS.includes(part.toolName))
      .map(part => part.toolCallId);
    if (lookups.length > 0) steps.push(lookups);
  }
  const old = new Set(steps.slice(0, -KEEP_LOOKUP_STEPS).flat());
  const cleared = new Set<string>();
  for (const message of prompt) {
    if (message.role !== 'tool') continue;
    for (const part of message.content) {
      if (
        old.has(part.toolCallId) &&
        JSON.stringify(part.output).length >= MIN_CLEARED_CHARS
      ) {
        cleared.add(part.toolCallId);
      }
    }
  }
  return cleared;
}

/**
 * The calls whose results are cleared in whole batches, oldest first. Where a
 * batch ends depends only on what came before it, and once enough follows it
 * more only adds to that: a longer prompt clears the same calls as a shorter
 * one did, and now and then a batch more. The results of the latest step
 * stay, as the model hasn't read them yet.
 */
function clearableBatches(prompt: Prompt): Set<string> {
  const lookups: { id: string; chars: number }[] = [];
  let read = 0;
  for (const message of prompt) {
    if (message.role === 'assistant') read = lookups.length;
    if (message.role !== 'tool') continue;
    for (const part of message.content) {
      if (part.type !== 'tool-result') continue;
      if (!LOOKUP_TOOLS.includes(part.toolName)) continue;
      lookups.push({ id: part.toolCallId, chars: charsOf(part.output) });
    }
  }
  const cleared = new Set<string>();
  let batch: string[] = [];
  let chars = 0;
  let after = lookups.reduce((sum, lookup) => sum + lookup.chars, 0);
  for (const [index, lookup] of lookups.slice(0, read).entries()) {
    if (lookup.chars >= MIN_CLEARED_CHARS) batch.push(lookup.id);
    chars += lookup.chars;
    after -= lookup.chars;
    if (chars < BATCH_CHARS) continue;
    const later = lookups.length - index - 1;
    if (later < KEEP_LOOKUPS && after < MAX_KEPT_CHARS) break;
    for (const id of batch) cleared.add(id);
    batch = [];
    chars = 0;
  }
  return cleared;
}

/** The length of a result, with each image counted for about its tokens. */
function charsOf(output: unknown): number {
  let images = 0;
  const text = JSON.stringify(output, (_key, value: unknown) => {
    if (!isImage(value)) return value;
    images++;
    return null;
  });
  return (text?.length ?? 0) + images * IMAGE_CHARS;
}

function isImage(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const { mediaType } = value as { mediaType?: unknown };
  return typeof mediaType === 'string' && mediaType.startsWith('image/');
}
