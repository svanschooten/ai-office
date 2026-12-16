import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { looseSchemas } from '../base-agent';

/** Steps a model gets: its call, and two to correct one that was refused. */
const MAX_STEPS = 3;

/** Ends the prompt of a model that replies with the tool. */
export const SEND_REPLY_PROMPT =
  'Reply by calling the send_reply tool once, with your whole answer as its message.';

/** Whether the model replies with the tool: those of local servers. */
export function repliesByTool(backendType: string | null): boolean {
  return backendType === 'openai-compatible' || backendType === 'ollama';
}

/**
 * Takes the CEO's reply as a call of a `send_reply` tool.
 *
 * For local models. In a request without tools, qwen3.5-4b reasons for
 * minutes, at times until its answer is cut off; with a tool to call, it
 * reasons briefly. It must be a tool that ends the work: one that looks
 * something up is called step after step instead.
 */
export function sendReply(backendType: string) {
  let sent = '';
  const tool = createTool({
    id: 'send_reply',
    description: 'Send your reply to the one who asked',
    inputSchema: z.object({
      message: z.string().min(1).describe('Your whole answer, in Markdown'),
    }),
    execute: async ({ message }: { message: string }) => {
      sent = message;
      return { success: true };
    },
  });
  return {
    options: {
      toolsets: { ceo: looseSchemas({ send_reply: tool }, backendType) },
      maxSteps: MAX_STEPS,
      stopWhen: () => sent !== '',
    },
    /** What was sent, or else what the model wrote as text. */
    reply: (text: string): string => (sent.trim() === '' ? text : sent),
  };
}
