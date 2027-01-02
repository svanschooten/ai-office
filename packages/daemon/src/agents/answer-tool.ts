import type { ShownImage } from '../runtime/attachments';
import type { Agent } from '@mastra/core/agent';
import { createTool } from '@mastra/core/tools';
import type { z } from 'zod';
import { refusesTools } from '../runtime/model-errors';
import { looseSchemas, type BeforeStep, type CallMeter } from './base-agent';
import { withoutLeakedCalls } from './leaked-call';

/** Steps a model gets: its call, and two to correct one that was refused. */
const MAX_STEPS = 3;

/**
 * A tool call the backend couldn't parse comes back as text, whole or cut
 * off.
 */
const CALL_AS_TEXT =
  /<tool_call>[\s\S]*?(?:<\/tool_call>|$)|<function=[\s\S]*?(?:<\/function>|$)|<\/tool_call>/g;

/** The one tool a model hands its answer in with. */
export interface AnswerTool<T> {
  id: string;
  description: string;
  schema: z.ZodType<T>;
  /** Ends the prompt: tells the model to call the tool. */
  prompt: string;
}

/** What a model answered: its call, or else what it wrote as text. */
export interface ToolAnswer<T> {
  /** The result of the model call. */
  result: Awaited<ReturnType<Agent['generate']>>;
  given?: T | undefined;
  /** Empty when the model tried to call the tool and never got it right. */
  text: string;
}

/** A question with the pictures that go with it. */
export function withImages(text: string, images: readonly ShownImage[] = []) {
  if (images.length === 0) return text;
  return [
    {
      role: 'user' as const,
      content: [
        { type: 'text' as const, text },
        ...images.map(({ data, mediaType }) => ({
          type: 'file' as const,
          data,
          mediaType,
        })),
      ],
    },
  ];
}

/** Whether a model on this backend type hands in its answers with a tool. */
export function answersByTool(backendType: string | null): boolean {
  return backendType === 'openai-compatible' || backendType === 'ollama';
}

/**
 * Asks a local model for an answer as a call of a tool. Undefined when the
 * model can't be given tools: ask it without.
 *
 * In a request without tools, qwen3.5-4b reasons for minutes, at times until
 * its answer is cut off; with a tool to call, it reasons briefly. It must be
 * a tool that ends the work: one that looks something up is called step
 * after step instead.
 */
export async function answerByTool<T>(
  agent: Agent,
  prompt: string,
  tool: AnswerTool<T>,
  call: {
    backendType: string | null;
    meter: CallMeter;
    /** Waits for the backend's rate limits before another request. */
    beforeStep: BeforeStep;
    maxOutputTokens?: number | undefined;
    images?: readonly ShownImage[] | undefined;
  }
): Promise<ToolAnswer<T> | undefined> {
  let given: { answer: T } | undefined;
  const tools = {
    [tool.id]: createTool({
      id: tool.id,
      description: tool.description,
      inputSchema: tool.schema,
      execute: async (answer: T) => {
        given = { answer: withoutLeakedCalls(answer).args };
        return { success: true };
      },
    }),
  };
  let result: ToolAnswer<T>['result'];
  try {
    const asked = withImages(`${prompt}\n\n${tool.prompt}`, call.images);
    result = await agent.generate(asked, {
      toolsets: { answer: looseSchemas(tools, call.backendType ?? '') },
      maxSteps: MAX_STEPS,
      stopWhen: () => given !== undefined,
      prepareStep: call.beforeStep,
      onStepFinish: call.meter.onStepFinish,
      abortSignal: call.meter.signal,
      ...(call.maxOutputTokens === undefined
        ? {}
        : { modelSettings: { maxOutputTokens: call.maxOutputTokens } }),
    });
  } catch (error) {
    if (!refusesTools(error)) throw error;
    await call.beforeStep({ stepNumber: 1 });
    return undefined;
  }
  // What it says beside a call is no answer, so only a last step without one
  const last = result.steps.at(-1);
  const text =
    last === undefined
      ? result.text
      : last.toolCalls.length > 0
        ? ''
        : last.text;
  return {
    result,
    given: given?.answer,
    text: text.replace(CALL_AS_TEXT, '').trim(),
  };
}
