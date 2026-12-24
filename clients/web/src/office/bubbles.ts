/** What shows over people for a moment: what they say, and the tools they use. */
import { FilePen, FileText, Globe, ListTodo, MessageSquare, Search, Terminal, Wrench, type LucideIcon } from '@lucide/vue';
import { onBeforeUnmount, shallowRef } from 'vue';

export type Bubble = { kind: 'say'; text: string; /** The message it is from. */ message?: string | undefined } | { kind: 'tool'; tool: string; ok: boolean };

/** How long each shows, in milliseconds. */
const SHOWN = { say: 4000, tool: 2000 };

const ICONS: ReadonlyArray<readonly [RegExp, LucideIcon]> = [
  [/^execute_/, Terminal],
  [/^(write_|submit_plan)/, FilePen],
  [/^(read_|list_files|manage_project_doc)/, FileText],
  [/search/, Search],
  [/^web_/, Globe],
  [/^(ask|notify)_/, MessageSquare],
  [/^(task|project)_/, ListTodo],
];
export const toolIcon = (tool: string): LucideIcon => ICONS.find(([name]) => name.test(tool))?.[1] ?? Wrench;

/** At most one per person: the newest, but what they say isn't cut short by a tool. */
export function useBubbles() {
  const bubbles = shallowRef<ReadonlyMap<string, Bubble>>(new Map());
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const drop = (id: string) => {
    clearTimeout(timers.get(id));
    timers.delete(id);
    bubbles.value = new Map([...bubbles.value].filter(([who]) => who !== id));
  };
  const show = (id: string, bubble: Bubble) => {
    if (bubble.kind === 'tool' && bubbles.value.get(id)?.kind === 'say') return;
    clearTimeout(timers.get(id));
    bubbles.value = new Map(bubbles.value).set(id, bubble);
    timers.set(id, setTimeout(() => drop(id), SHOWN[bubble.kind]));
  };
  /** What the pointer is on stays, to be clicked. */
  const hold = (id: string) => clearTimeout(timers.get(id));
  const release = (id: string) => {
    const bubble = bubbles.value.get(id);
    if (bubble !== undefined) show(id, bubble);
  };
  const clear = () => {
    timers.forEach(clearTimeout);
    timers.clear();
    bubbles.value = new Map();
  };
  onBeforeUnmount(clear);
  return { bubbles, show, hold, release, clear };
}
