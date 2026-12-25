/** What a turn's steps count for, and whether it reaches its limits. */
import { ModelCallError } from '../../runtime/model-errors';
import { usageOf } from '../base-agent';

/**
 * Whether the step about to run is the last a turn may have: the last by
 * number, or one that uses up its tokens if it takes as many as the step
 * before it. A turn's first step has nothing to round off.
 */
export function isLastStep(
  done: readonly unknown[],
  left: { steps: number; tokens: number }
): boolean {
  if (done.length === 0) return false;
  return (
    done.length + 1 >= left.steps ||
    limitTokensOf(done) + limitTokensOf(done.slice(-1)) >= left.tokens
  );
}

/** The tokens a loop's finished steps used. */
export function tokensOf(steps: readonly unknown[]): number {
  let total = 0;
  for (const step of steps) {
    const { inputTokens, outputTokens } = usageOf(step);
    total += (inputTokens ?? 0) + (outputTokens ?? 0);
  }
  return total;
}

/**
 * What a loop's finished steps count for the turn's limit. Every step sends
 * the whole conversation again, so what came from the provider's cache counts
 * for a tenth, about its price; in full, a turn that read a few long files
 * was over after some steps.
 */
export function limitTokensOf(steps: readonly unknown[]): number {
  let cached = 0;
  for (const step of steps) {
    const { inputTokens, cachedTokens } = usageOf(step);
    cached += Math.min(cachedTokens ?? 0, inputTokens ?? 0);
  }
  return tokensOf(steps) - Math.floor(cached * 0.9);
}

/** The model refused the prompt as too long for its context window. */
export function isContextTooLong(error: unknown): boolean {
  return (
    error instanceof ModelCallError &&
    error.failure.reason === 'context_too_long'
  );
}
