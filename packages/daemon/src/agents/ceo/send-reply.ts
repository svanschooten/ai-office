import { z } from 'zod';
import type { AnswerTool } from '../answer-tool';

/** How a local model replies to the one who asked. */
export const SEND_REPLY: AnswerTool<{ message: string }> = {
  id: 'send_reply',
  description: 'Send your reply to the one who asked',
  schema: z.object({
    message: z.string().min(1).describe('Your whole answer, in Markdown'),
  }),
  prompt:
    'Reply by calling the send_reply tool once, with your whole answer as its message.',
};
