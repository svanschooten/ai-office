/**
 * The red bin in the lobby: messages that could not be delivered. The daemon
 * keeps them for good, so each browser remembers which the user looked at;
 * the bin holds the others.
 */
import type { Message } from '@svanschooten/ai-office-contract';
import { computed, shallowRef, type MaybeRefOrGetter } from 'vue';
import { useMail } from '@/api/queries';
import { remember, remembered } from '@/lib/storage';

const LOOKED = 'aio.office.undeliverable';

function read(): ReadonlySet<string> {
  try {
    const ids: unknown = JSON.parse(remembered(LOOKED) ?? '[]');
    return new Set(Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Shared by the lobby and its mail room. */
const looked = shallowRef<ReadonlySet<string>>();

export function useBin(enabled: MaybeRefOrGetter<boolean> = true) {
  looked.value ??= read();
  const dead = useMail('dead', enabled);
  const fresh = computed(() => (dead.data.value ?? []).filter(m => looked.value?.has(m.id) !== true).length);
  /** The user looked at these, which are all that are kept track of. */
  function empty(messages: readonly Pick<Message, 'id'>[]) {
    looked.value = new Set(messages.map(m => m.id));
    remember(LOOKED, JSON.stringify([...looked.value]));
  }
  return { dead, fresh, empty };
}
