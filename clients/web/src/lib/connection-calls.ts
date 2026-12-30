/** The calls of tools that wait for the user, as cards. */
import type { ConnectionCall } from '@svanschooten/ai-office-contract';
import { computed, ref, watch } from 'vue';
import { useConnectionCalls } from '@/api/queries';

/**
 * Those `wanted`, the oldest first. One that was shown stays when it is
 * settled, so that its card can say how it went, until it is hidden.
 */
export function useCallCards(wanted: (call: ConnectionCall) => boolean) {
  const calls = useConnectionCalls();
  const seen = ref<ConnectionCall[]>([]);
  watch(
    () => calls.data.value,
    list => {
      for (const call of list ?? []) {
        if (!seen.value.some(c => c.id === call.id)) seen.value.push(call);
      }
    },
    { immediate: true }
  );
  return {
    /** Not yet known which items of the inbox are calls. */
    loading: computed(() => calls.isPending.value),
    /** Every call there was, also those of others. */
    known: computed(() => new Set(seen.value.map(c => c.id))),
    ids: computed(() => seen.value.filter(wanted).map(c => c.id)),
    hide: (id: string) => (seen.value = seen.value.filter(c => c.id !== id)),
  };
}
