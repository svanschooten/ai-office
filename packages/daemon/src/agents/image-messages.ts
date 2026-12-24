import type {
  ProcessLLMRequestArgs,
  ProcessLLMRequestResult,
  Processor,
} from '@mastra/core/processors';

type Prompt = ProcessLLMRequestArgs['prompt'];

/** An image in a tool's result, as either version of the AI SDK writes it. */
interface ImagePart {
  type: string;
  data: string;
  mediaType: string;
}

const isImage = (part: object): part is ImagePart =>
  'type' in part &&
  (part.type === 'media' || part.type === 'image-data') &&
  'mediaType' in part &&
  String(part.mediaType).startsWith('image/');

/**
 * Images for servers with OpenAI's chat API, where a tool's result can only
 * be text: the picture would be sent as a long line of letters. It moves to
 * a message of its own, right after the results of that step.
 *
 * It must be the last of the processors, as the others count messages.
 */
export class ImageMessages implements Processor<'image-messages'> {
  readonly id = 'image-messages';
  readonly name = 'ImageMessages';

  processLLMRequest({
    prompt,
  }: ProcessLLMRequestArgs): ProcessLLMRequestResult | undefined {
    const sent: Prompt = [];
    let waiting: ImagePart[] = [];
    let moved = false;
    const flush = () => {
      if (waiting.length === 0) return;
      sent.push({
        role: 'user',
        content: [
          { type: 'text', text: 'The images read_file returned, in order:' },
          ...waiting.map(({ data, mediaType }) => ({
            type: 'file' as const,
            data,
            mediaType,
          })),
        ],
      });
      waiting = [];
    };
    for (const message of prompt) {
      if (message.role !== 'tool') {
        flush();
        sent.push(message);
        continue;
      }
      const content = message.content.map(part => {
        if (!('output' in part) || part.output.type !== 'content') return part;
        const images = (part.output.value as object[]).filter(isImage);
        if (images.length === 0) return part;
        moved = true;
        waiting.push(...images);
        const text = part.output.value
          .flatMap(item => (item.type === 'text' ? [item.text] : []))
          .join('\n');
        return { ...part, output: { type: 'text' as const, value: text } };
      });
      sent.push({ ...message, content } as Prompt[number]);
    }
    flush();
    return moved ? { prompt: sent } : undefined;
  }
}
