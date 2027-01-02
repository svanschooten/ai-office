/** What the user should know of a file before it is sent. */
import {
  fitsModels,
  MAX_SHOWN_BYTES,
  MAX_SHOWN_PIXELS,
  type Attachment,
} from '@svanschooten/ai-office-core/attachments';

import type { MessageIntent } from '@svanschooten/ai-office-core/message';

/** What an uploaded file will be sent with. */
export interface SentWith {
  for: 'project' | 'job' | 'change' | 'answer' | 'message';
  project?: string | undefined;
  /** Of a message: who it goes to, as an address. */
  to?: string | undefined;
  /** Of a message, `inform` when left out: the CEO's model gets what asks. */
  intent?: MessageIntent | undefined;
  /** Of a new small job. */
  position?: string | undefined;
  /** What was chosen for a new small job instead of its position's. */
  backend?: string | undefined;
  model?: string | undefined;
}

/** A model, and whether it can see images. */
export interface Viewer {
  who: string;
  model: string;
  sees: boolean;
}

export function warningsFor(file: Attachment, viewers: Viewer[]): string[] {
  if (!file.type.startsWith('image/')) return [];
  if (file.smaller !== true && !fitsModels(file)) {
    return [
      `${file.name} is too large to be shown to a model (over ${MAX_SHOWN_BYTES / 1024} kB, or ${MAX_SHOWN_PIXELS} pixels a side). The office couldn't make a smaller copy: workers can use the file, but not look at it. Attach a smaller one too if they should see it.`,
    ];
  }
  return viewers
    .filter(viewer => !viewer.sees)
    .map(
      viewer =>
        `${viewer.who} (${viewer.model}) can't see images, so doesn't see ${file.name}.`
    );
}
