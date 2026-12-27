/**
 * What one turn's tools did with files. Small models loop on a file, or
 * accept work without looking at it; the ledger lets the tools stop both.
 */

import * as path from 'path';
import { AIOfficeError } from '@svanschooten/ai-office-core/errors';

/** How often a turn may write the same file. */
export const MAX_WRITES_PER_FILE = 3;

/**
 * How many images a turn may look at. Each stays in the prompt for a while,
 * and Anthropic takes only smaller ones in a request with more than 20.
 */
export const MAX_IMAGES = 20;

export class TurnLedger {
  private readonly writes = new Map<string, number>();
  private readonly reads = new Set<string>();
  private images = 0;
  private refusals = 0;
  private pauseNext = false;

  constructor(readonly turnId: string | undefined) {}

  /** A path as the project root sees it: `./a//b.md` is `a/b.md`. */
  static key(file: string): string {
    return path.posix
      .normalize(file.replace(/\\/g, '/'))
      .replace(/^(\.\/)+/, '')
      .replace(/^\/+/, '');
  }

  /**
   * Throws when this turn wrote `file` too often already, and for any file
   * after a second refusal: a model may still be offered write_file. An
   * append is no rewrite, and is refused only then.
   */
  checkWrite(file: string, rewrite = true): void {
    if (this.refusals >= 2) {
      throw new AIOfficeError(
        'write_file is off for the rest of this turn. Hand your task in with task_submit, or say what is wrong with task_block.'
      );
    }
    if (!rewrite) return;
    const times = this.writes.get(TurnLedger.key(file)) ?? 0;
    if (times >= MAX_WRITES_PER_FILE) {
      this.refusals++;
      this.pauseNext = true;
      const next =
        this.refusals >= 2
          ? 'write_file is off for the rest of this turn.'
          : 'You can still write other files.';
      throw new AIOfficeError(
        `You already wrote ${file} ${times} times in this turn. Stop rewriting it: hand your task in with task_submit, or say what is wrong with task_block. ${next}`
      );
    }
  }

  /**
   * Whether write_file sits out the next step. A small model repeats a
   * refused write, so after a refusal it skips one step, and after a second
   * the rest of the turn. Another file may need writing, as for a coder, so
   * the first refusal doesn't end the writing.
   */
  takeWritePause(): boolean {
    const paused = this.pauseNext || this.refusals >= 2;
    this.pauseNext = false;
    return paused;
  }

  /** Its task came back with something to fix: the files may change again. */
  allowRewrites(): void {
    this.writes.clear();
    this.refusals = 0;
    this.pauseNext = false;
  }

  /** Counts an image about to be shown; throws past the most of a turn. */
  showImage(): void {
    if (this.images >= MAX_IMAGES) {
      throw new AIOfficeError(
        `You looked at ${MAX_IMAGES} images in this turn, which is the most. Go on with what you saw, or finish the task and look at others in a later one.`
      );
    }
    this.images++;
  }

  wrote(file: string): void {
    const key = TurnLedger.key(file);
    this.writes.set(key, (this.writes.get(key) ?? 0) + 1);
  }

  read(file: string): void {
    this.reads.add(TurnLedger.key(file));
  }

  hasRead(file: string): boolean {
    return this.reads.has(TurnLedger.key(file));
  }
}
