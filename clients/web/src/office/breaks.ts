/** Who is on a break: idle for a while (behaviour.ts), so it changes by the clock too. */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { live, recentEvents } from '@/api/live';
import { useSnapshot } from '@/api/queries';
import { Breaks, takesAir } from './behaviour';

/** How often to look whether someone goes, in milliseconds. */
const EVERY = 5000;

const same = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every(id => b.has(id));

export function useBreaks() {
  const snapshot = useSnapshot();
  const breaks = new Breaks();
  const resting = ref<ReadonlySet<string>>(new Set());
  /** Those of them who take it on the roof. */
  const outside = ref<ReadonlySet<string>>(new Set());

  function rest() {
    const office = snapshot.data.value;
    if (office === undefined) return;
    const now = breaks.update(office, Date.now(), live.known ? recentEvents.value : undefined);
    // The same ones: nothing to draw again
    if (!same(now, resting.value)) resting.value = now;
    const out = new Set([...now].filter(id => takesAir(id, new Date())));
    if (!same(out, outside.value)) outside.value = out;
  }
  watch([() => snapshot.data.value, () => live.known], rest, { immediate: true, flush: 'sync' });

  let clock: ReturnType<typeof setInterval> | undefined;
  onMounted(() => (clock = setInterval(rest, EVERY)));
  onBeforeUnmount(() => clearInterval(clock));
  return { resting, outside };
}
