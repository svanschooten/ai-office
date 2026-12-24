import type {
  ProcessLLMRequestArgs,
  ProcessLLMRequestResult,
  Processor,
} from '@mastra/core/processors';

type Prompt = ProcessLLMRequestArgs['prompt'];

/**
 * What the office tells the model while a call's loop runs. Each note stays
 * where it was first sent: a message added to the loop's own list moves to
 * the end again at every step, and Anthropic's models refuse their earlier
 * thinking when what came before it changed. A backend can also cache a
 * prompt that only grows.
 */
export class TurnNotes implements Processor<'turn-notes'> {
  readonly id = 'turn-notes';
  readonly name = 'TurnNotes';

  /** The notes, each with how many messages of the loop go before it. */
  private readonly notes: { text: string; after: number | undefined }[] = [];

  /** Goes at the end of the next request, and stays there. */
  add(text: string): void {
    this.notes.push({ text, after: undefined });
  }

  processLLMRequest({
    prompt,
  }: ProcessLLMRequestArgs): ProcessLLMRequestResult | undefined {
    if (this.notes.length === 0) return undefined;
    const sent: Prompt = [...prompt];
    let added = 0;
    for (const note of this.notes) {
      note.after ??= prompt.length;
      sent.splice(note.after + added++, 0, {
        role: 'user',
        content: [{ type: 'text', text: note.text }],
      });
    }
    return { prompt: sent };
  }
}
