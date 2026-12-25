/**
 * What happens in the office while its building is shown: what people say and
 * do over their heads, and who walks through the lobby (behaviour.ts).
 */
import { onBeforeUnmount, ref, type Ref } from 'vue';
import { api } from '@/api/client';
import { onEvent } from '@/api/live';
import { useSnapshot } from '@/api/queries';
import { subjectOf } from '@/lib/chat';
import { isBare, passerOf, reactionTo, type Reaction } from './behaviour';
import { useBubbles } from './bubbles';
import { projectName, type Floor } from './model';

/** `draw`: have the game show it. */
export function useHappenings(floor: Readonly<Ref<Floor | undefined>>, draw: (reaction: Reaction) => void) {
  const snapshot = useSnapshot();
  const bubbles = useBubbles();
  /** Who walks through the lobby, by id, and what their label says. */
  const passing = ref<ReadonlyMap<string, { name: string; what: string }>>(new Map());

  /** It shows on the floor it happens on. Nothing waits for a page that isn't looked at. */
  const unhear = onEvent(event => {
    if (document.hidden || floor.value === undefined) return;
    const passer = floor.value.kind === 'lobby' ? passerOf(event) : undefined;
    if (passer !== undefined) {
      const project = snapshot.data.value?.projects.find(p => p.id === event.project_id);
      const parts = [passer.position, project && projectName(project)].filter(Boolean).join(', ');
      const what = passer.way === 'in' ? parts || 'hired' : `leaves ${parts}`.trim();
      passing.value = new Map(passing.value).set(passer.who, { name: passer.name, what });
      draw(passer);
      return;
    }
    const reaction = reactionTo(event, new Set(floor.value.people.map(p => p.id)));
    if (reaction === undefined) return;
    if (reaction.kind === 'tool') bubbles.show(reaction.who, reaction);
    else void react(reaction);
  });
  onBeforeUnmount(unhear);

  async function react(reaction: Exclude<Reaction, { kind: 'tool' }>) {
    if (reaction.kind === 'visit' && reaction.message !== undefined && isBare(reaction.text)) {
      // Its own first words then; the subject does when they can't be had
      const words = await api.getMessagesById(reaction.message).then(m => subjectOf(m.markdown.replace(/[*`#>]/g, '')), () => '');
      if (words !== '') reaction = { ...reaction, text: words };
    }
    draw(reaction);
  }

  /** On another floor. */
  function clear() {
    passing.value = new Map();
    bubbles.clear();
  }
  return { bubbles, passing, clear };
}
