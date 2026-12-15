/** The things on a project's floor that open a panel, by the `opens` of its map. */
import { Mail, Package, Presentation, ScrollText, type LucideIcon } from '@lucide/vue';

export interface Thing {
  name: string;
  about: string;
  icon: LucideIcon;
}

export const THINGS = {
  whiteboard: { name: 'Whiteboard', about: 'The tasks, the plan and the brief', icon: Presentation },
  postbox: { name: 'Post box', about: 'The project’s messages', icon: Mail },
  plan: { name: 'Meeting table', about: 'The plan', icon: ScrollText },
  boxes: { name: 'Finished work', about: 'The tasks that are done', icon: Package },
} satisfies Record<string, Thing>;
export type ThingId = keyof typeof THINGS;

export const isThing = (id: string): id is ThingId => Object.hasOwn(THINGS, id);

/** What is open beside or over the floor. */
export type Opened = { kind: 'person'; id: string; /** To write with them. */ chat?: true } | { kind: 'thing'; id: ThingId };
