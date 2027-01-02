/**
 * A model that answers from a script instead of calling a provider, so the
 * whole office can run deterministically and without a network. It speaks
 * the AI SDK's language model interface, which Mastra calls.
 */
import * as fs from 'fs';
import { setTimeout as sleep } from 'timers/promises';
import { FakePrompt, FakeReply, ScriptPlayer } from './script';

/** One call, as `record` writes it. */
export interface FakeCall {
  at: string;
  model: string;
  system: string;
  last: string;
  afterTool?: string | undefined;
  /** How many files, such as images, came with the messages. */
  files?: number | undefined;
  /** The tools the agent offered. */
  tools: string[];
  turn: number;
  rule?: string | undefined;
  reply: FakeReply;
}

/** The script's player and where its calls are recorded, shared by a backend. */
export class FakeProvider {
  constructor(
    private readonly player: ScriptPlayer,
    private readonly recordFile?: string | undefined
  ) {}

  async answer(model: string, options: CallOptions) {
    const prompt = readPrompt(options.prompt);
    const answer = this.player.answer(prompt);
    this.record({
      at: new Date().toISOString(),
      model,
      system: prompt.system,
      last: prompt.last,
      afterTool: prompt.afterTool,
      files: filesIn(options.prompt),
      tools: (options.tools ?? []).map(t => t.name),
      turn: answer.turn,
      rule: answer.rule,
      reply: answer.reply,
    });
    const { reply } = answer;
    if (reply.latency_ms !== undefined) {
      await sleep(reply.latency_ms, undefined, {
        signal: options.abortSignal,
      });
    }
    options.abortSignal?.throwIfAborted();
    if (reply.error !== undefined) throw providerError(reply.error);
    return reply;
  }

  private record(call: FakeCall): void {
    if (this.recordFile === undefined) return;
    fs.appendFileSync(this.recordFile, `${JSON.stringify(call)}\n`, {
      mode: 0o600,
    });
  }
}

interface Part {
  type: string;
  text?: string;
  toolName?: string;
  output?: unknown;
}

interface PromptMessage {
  role: string;
  content: string | Part[];
}

interface CallOptions {
  prompt: PromptMessage[];
  tools?: { name: string }[] | undefined;
  abortSignal?: AbortSignal | undefined;
}

function textOf(message: PromptMessage): string {
  if (typeof message.content === 'string') return message.content;
  return message.content
    .map(part =>
      part.type === 'tool-result'
        ? JSON.stringify(part.output)
        : (part.text ?? '')
    )
    .filter(text => text !== '')
    .join('\n');
}

function filesIn(prompt: PromptMessage[]): number | undefined {
  const count = prompt
    .flatMap(m => (typeof m.content === 'string' ? [] : m.content))
    .filter(part => part.type === 'file').length;
  return count === 0 ? undefined : count;
}

function readPrompt(prompt: PromptMessage[]): FakePrompt {
  const system = prompt.filter(m => m.role === 'system').map(textOf);
  const last = prompt.at(-1);
  return {
    system: system.join('\n'),
    last: last === undefined ? '' : textOf(last),
    afterTool:
      last?.role === 'tool' && Array.isArray(last.content)
        ? last.content.at(-1)?.toolName
        : undefined,
    all: prompt.map(textOf).join('\n'),
  };
}

/** An error shaped like the AI SDK's, for the retry policy to classify. */
function providerError(error: NonNullable<FakeReply['error']>): Error {
  const failure = new Error(error.message ?? `HTTP ${error.status}`);
  failure.name = 'AI_APICallError';
  return Object.assign(failure, {
    statusCode: error.status,
    responseHeaders:
      error.retry_after === undefined
        ? {}
        : { 'retry-after': String(error.retry_after) },
    isRetryable: error.status === 429 || error.status >= 500,
  });
}

let calls = 0;

function contentOf(reply: FakeReply) {
  const text =
    reply.object === undefined ? reply.text : JSON.stringify(reply.object);
  const tools = (reply.tools ?? []).map(tool => ({
    type: 'tool-call' as const,
    toolCallId: `fake-call-${++calls}`,
    toolName: tool.name,
    input: JSON.stringify(tool.args),
  }));
  return {
    text: text ?? '',
    tools,
    finishReason:
      tools.length === 0 ? ('stop' as const) : ('tool-calls' as const),
  };
}

function usageOf(reply: FakeReply) {
  const input = reply.tokens?.input ?? 7;
  const output = reply.tokens?.output ?? 3;
  return {
    inputTokens: input,
    outputTokens: output,
    totalTokens: input + output,
  };
}

/** The model Mastra is given for a model id on a `fake` backend. */
export function fakeModel(provider: FakeProvider, modelId: string) {
  return {
    specificationVersion: 'v2' as const,
    provider: 'fake',
    modelId,
    supportedUrls: {},
    async doGenerate(options: CallOptions) {
      const reply = await provider.answer(modelId, options);
      const { text, tools, finishReason } = contentOf(reply);
      return {
        content: [
          ...(text === '' ? [] : [{ type: 'text' as const, text }]),
          ...tools,
        ],
        finishReason,
        usage: usageOf(reply),
        warnings: [],
      };
    },
    async doStream(options: CallOptions) {
      const reply = await provider.answer(modelId, options);
      const { text, tools, finishReason } = contentOf(reply);
      const parts = [
        { type: 'stream-start', warnings: [] },
        ...(text === ''
          ? []
          : [
              { type: 'text-start', id: 'text' },
              { type: 'text-delta', id: 'text', delta: text },
              { type: 'text-end', id: 'text' },
            ]),
        ...tools,
        { type: 'finish', finishReason, usage: usageOf(reply) },
      ];
      return {
        stream: new ReadableStream({
          start(controller) {
            for (const part of parts) controller.enqueue(part);
            controller.close();
          },
        }),
      };
    },
  };
}
