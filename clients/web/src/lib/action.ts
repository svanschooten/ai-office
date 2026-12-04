/** An action a button starts: busy while it runs, its error kept to show. */
import { useQueryClient } from '@tanstack/vue-query';
import { ref } from 'vue';

export function useAction() {
  const client = useQueryClient();
  const busy = ref(false);
  const error = ref<unknown>(null);

  /** Run it, then refresh what it may have changed; rethrows nothing. */
  async function run(
    action: () => Promise<unknown>,
    stale: readonly (readonly string[])[] = []
  ): Promise<boolean> {
    busy.value = true;
    error.value = null;
    try {
      await action();
      await Promise.all(
        stale.map(queryKey => client.invalidateQueries({ queryKey: [...queryKey] }))
      );
      return true;
    } catch (e) {
      error.value = e;
      return false;
    } finally {
      busy.value = false;
    }
  }

  return { busy, error, run };
}
