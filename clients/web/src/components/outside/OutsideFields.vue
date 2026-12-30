<script setup lang="ts">
/** What workers get from outside: connections, and the web. Positions are the admin's to see. */
import { computed, useId } from 'vue';
import { may } from '@/api/client';
import { useConnections, usePositions } from '@/api/queries';
import { unfinished, UNFINISHED, type Grant, type Outside } from '@/lib/outside';
import ErrorNote from '../ErrorNote.vue';

const model = defineModel<Outside>({ required: true });
const props = defineProps<{
  /** It has one worker, so who gets a connection is not asked. */
  single?: boolean;
  /** Where a heading is above it already. */
  plain?: boolean;
  disabled?: boolean;
}>();

const uid = useId();
const connections = useConnections();
const chooses = computed(() => may('admin'));
const known = usePositions(chooses);
const positions = computed(() =>
  [...(known.data.value?.values() ?? [])]
    .filter(p => p.role === 'worker' && p.id !== 'ceo')
    .sort((a, b) => a.name.localeCompare(b.name))
);

const grantOf = (id: string) => model.value.connections.find(g => g.connection === id);
/** Those of the office, and those chosen that it has no more, so they can be unticked. */
const rows = computed(() => {
  const all = connections.data.value;
  const listed = (all ?? []).map(c => ({ id: c.id, note: toolsNote(c.tools.filter(t => t.state === 'on').length) }));
  const lost = model.value.connections
    .filter(g => !listed.some(c => c.id === g.connection))
    .map(g => ({ id: g.connection, note: all === undefined ? '' : 'The office has this connection no more. Untick it.' }));
  return [...listed, ...lost];
});
const toolsNote = (on: number) => (on === 0 ? 'No tool is on yet' : `${on} ${on === 1 ? 'tool' : 'tools'} on`);
/** Chosen ids stay in the list, also when the position is gone. */
const choices = (grant: Grant) => [
  ...positions.value.map(p => ({ id: p.id, name: p.name })),
  ...(grant.positions ?? []).filter(id => !positions.value.some(p => p.id === id)).map(id => ({ id, name: id })),
];

const set = (connections: Grant[]) => (model.value.connections = connections);
const checked = (event: Event) => (event.target as HTMLInputElement).checked;
const tick = (id: string, on: boolean) => set(on ? [...model.value.connections, { connection: id }] : model.value.connections.filter(g => g.connection !== id));
const who = (id: string, chosen: string[] | undefined) =>
  set(model.value.connections.map(g => (g.connection !== id ? g : { connection: id, ...(chosen === undefined ? {} : { positions: chosen }) })));
const position = (grant: Grant, id: string, on: boolean) =>
  who(grant.connection, on ? [...(grant.positions ?? []), id] : (grant.positions ?? []).filter(p => p !== id));
/** A small job only shows it when it was limited already, so that it can be seen and undone. */
const showsWho = (grant: Grant) => grant.positions !== undefined || (!props.single && chooses.value);
</script>

<template>
  <fieldset class="stack" :disabled="disabled">
    <legend class="label" :class="{ 'sr-only': plain }">From outside</legend>
    <ErrorNote :error="connections.error.value" />
    <div v-for="row in rows" :key="row.id" class="connection">
      <label class="check">
        <input type="checkbox" :checked="grantOf(row.id) !== undefined" @change="tick(row.id, checked($event))" />
        <span><b>{{ row.id }}</b> <span class="muted">{{ row.note }}</span></span>
      </label>
      <template v-if="grantOf(row.id) && showsWho(grantOf(row.id)!)">
        <div class="who row" role="group" :aria-label="`Who gets ${row.id}`">
          <label class="check"><input type="radio" :name="`${uid}-${row.id}`" :checked="grantOf(row.id)!.positions === undefined" @change="who(row.id, undefined)" />All workers</label>
          <label class="check"><input type="radio" :name="`${uid}-${row.id}`" :checked="grantOf(row.id)!.positions !== undefined" :disabled="!chooses" @change="who(row.id, [])" />Chosen positions</label>
        </div>
        <div v-if="grantOf(row.id)!.positions !== undefined" class="who row">
          <template v-if="chooses">
            <label v-for="p in choices(grantOf(row.id)!)" :key="p.id" class="check">
              <input type="checkbox" :checked="grantOf(row.id)!.positions!.includes(p.id)" @change="position(grantOf(row.id)!, p.id, checked($event))" />{{ p.name }}
            </label>
          </template>
          <span v-else class="muted">Only: {{ grantOf(row.id)!.positions!.join(', ') }}</span>
        </div>
      </template>
    </div>
    <ErrorNote :error="known.error.value" />
    <p v-if="unfinished(model.connections)" class="problem" role="alert">{{ UNFINISHED }}</p>
    <p v-if="connections.data.value && rows.length === 0" class="muted hint">You can add connections in Settings, Tools.</p>
    <label class="check">
      <input type="checkbox" :checked="model.web" @change="model.web = checked($event)" />
      <span>Workers may use the web</span>
    </label>
    <p v-if="model.web && model.connections.length > 0" class="note tone-warn" role="note">
      With the web on, a worker that a text fooled could put what it read in a web address. Turn the web off to prevent that.
    </p>
  </fieldset>
</template>

<style scoped>
fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
legend { padding: 0; margin-bottom: 6px; }
.check { display: flex; align-items: flex-start; gap: 6px; font-size: 13px; overflow-wrap: anywhere; }
.check input { flex: none; margin-top: 4px; }
.who { padding-left: 22px; }
.hint, .problem, .note { margin: 0; font-size: 13px; }
.problem { color: var(--danger-fg); }
</style>
