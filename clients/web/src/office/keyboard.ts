/** The building's keys: PgUp and PgDn for the next floor, Esc one step out. */
import { onBeforeUnmount, onMounted } from 'vue';

/** Something that Esc closes or leaves; `target`: what has the keys. */
export interface StepOut {
  when: (target: Element | null) => boolean;
  leave: (target: Element | null) => void;
}

/** PgUp and PgDn scroll what is open, and a list of people that is too long. */
function scrolls(target: Element | null): boolean {
  if (target === null) return false;
  if (target.closest('.opened') !== null) return true;
  const list = target.closest('.side');
  return list !== null && list.scrollHeight > list.clientHeight;
}

/** Out of a text being written, to the panel it is in. */
export const text: StepOut = {
  when: target => target?.matches('.opened :is(input, textarea)') === true,
  leave: target => target?.closest<HTMLElement>('.opened > .content')?.focus(),
};

export function useKeyboard({ active, step, out }: {
  /** The building is shown. */
  active: () => boolean;
  /** To the next floor. */
  step: (up: boolean) => void;
  /** What Esc leaves: the first of these that is there. */
  out: readonly StepOut[];
}) {
  function onKey(event: KeyboardEvent) {
    if (!active() || event.ctrlKey || event.metaKey || event.altKey) return;
    // A dialog that asks something has the keys
    if (document.querySelector('.overlay') !== null) return;
    const target = event.target instanceof Element ? event.target : null;
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      if (scrolls(target)) return;
      step(event.key === 'PageUp');
    } else {
      const inner = event.key === 'Escape' ? out.find(o => o.when(target)) : undefined;
      if (inner === undefined) return;
      inner.leave(target);
    }
    event.preventDefault();
  }
  // Before the page's dialogs, which are gone once they have had it
  onMounted(() => window.addEventListener('keydown', onKey, { capture: true }));
  onBeforeUnmount(() => window.removeEventListener('keydown', onKey, { capture: true }));
}
