/** Showing something again whenever the office changes it. */
import { UnreachableError } from '../api/client';
import { CommandContext } from './context';
import { coalesced, followEvents, FollowQuery } from './follow';

/**
 * Show, then show again after every event `query` matches, until interrupted.
 * What changes between the first look and the stream opening is not lost: the
 * stream opens with another look.
 */
export async function showOnChange(
  context: CommandContext,
  query: FollowQuery,
  show: () => Promise<void>
): Promise<void> {
  // A daemon that goes away is the stream's to wait for: it looks again
  const view = coalesced(() =>
    show().catch(error => {
      if (!(error instanceof UnreachableError)) throw error;
    })
  );
  const stop = new AbortController();
  const signal = AbortSignal.any([context.interrupted, stop.signal]);
  let failure: unknown;
  const changed = () => {
    view.changed();
    // A view that can't be shown ends the watching
    view.settled().catch(error => {
      failure = error;
      stop.abort();
    });
  };
  await followEvents(context.client, query, changed, {
    signal,
    onOpen: changed,
    onNotice: text => context.notice(text),
  });
  await view.settled();
  if (failure !== undefined) throw failure;
}
