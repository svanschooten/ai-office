<script setup lang="ts">
/**
 * The tools of a connection, with all that a model reads of each. That text is
 * not trusted: it is only ever shown as plain text, hidden characters and all.
 */
import type { McpConnection, McpTool } from '@svanschooten/ai-office-contract';
import { TriangleAlert } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { visible, visibleLine } from '@/lib/connections';

const props = defineProps<{ connection: McpConnection }>();
const { busy, error, run } = useAction();

const CLAIMS = {
  reads: { text: 'says it only reads', tone: 'tone-info' },
  changes: { text: 'says it changes things', tone: 'tone-warn' },
  none: { text: "doesn't say", tone: 'tone-warn' },
} as const;
const STATES = {
  on: { text: 'on', tone: 'tone-ok' },
  off: { text: 'off', tone: 'tone-muted' },
  new: { text: 'off, new', tone: 'tone-muted' },
  changed: { text: 'off, changed since you agreed', tone: 'tone-warn' },
  gone: { text: 'off, the service no longer has it', tone: 'tone-danger' },
} as const;

const canTick = (tool: McpTool) => tool.state !== 'on' && tool.state !== 'gone';

/** The ticked tools, each with the version that was on screen when ticked. */
const ticked = ref(new Map<string, string>());
const dropped = ref(false);
const isTicked = (tool: McpTool) => ticked.value.get(tool.name) === tool.version;
const chosen = computed(() => props.connection.tools.filter(t => canTick(t) && isTicked(t)));
const unsure = computed(() => chosen.value.filter(t => t.claim !== 'reads'));
const readers = computed(() => props.connection.tools.filter(t => canTick(t) && t.claim === 'reads'));

// A tick on what is no longer there goes, for good: it was not what you read
watch(
  () => props.connection.tools,
  tools => {
    for (const [name, version] of ticked.value) {
      const tool = tools.find(t => t.name === name);
      if (tool === undefined || tool.version !== version || !canTick(tool)) {
        ticked.value.delete(name);
        if (tool?.state !== 'on') dropped.value = true;
      }
    }
  }
);

function tick(tool: McpTool, on: boolean) {
  dropped.value = false;
  if (on) ticked.value.set(tool.name, tool.version);
  else ticked.value.delete(tool.name);
}
function tickReaders() {
  for (const tool of readers.value) tick(tool, true);
}

const search = ref('');
const searchable = computed(() => props.connection.tools.length > 10);
const shown = computed(() => {
  const words = searchable.value ? search.value.trim().toLowerCase() : '';
  return words === ''
    ? props.connection.tools
    : props.connection.tools.filter(t => `${t.name}\n${t.description}`.toLowerCase().includes(words));
});

const schema = (tool: Pick<McpTool, 'inputSchema'>) => visible(JSON.stringify(tool.inputSchema, null, 2));
const isLong = (text: string) => text.length > 500 || text.split('\n').length > 8;

const stale = [keys.connections, keys.inbox];
const set = (tools: { name: string; on: boolean; version?: string }[]) =>
  run(() => api.putConnectionsByIdTools(props.connection.id, { tools }), stale);

async function turnOn() {
  dropped.value = false;
  const tools = chosen.value.map(t => ({ name: t.name, on: true, version: ticked.value.get(t.name)! }));
  if (await set(tools)) ticked.value.clear();
}
const turnOff = (tool: McpTool) => set([{ name: tool.name, on: false }]);
</script>

<template>
  <div class="stack-3">
    <p class="muted small">
      Every tool is off until you turn it on. Read what it says first: a model reads the same text,
      and any of it can steer a worker. What a tool says about only reading was not checked by anyone.
    </p>
    <label v-if="searchable" class="field">
      <span class="label">Search the tools</span>
      <input v-model="search" class="input" type="search" />
    </label>
    <p v-if="connection.tools.length === 0" class="muted">This service has no tools.</p>
    <p v-else-if="shown.length === 0" class="muted">No tool matches your search.</p>

    <ul class="tools">
      <li v-for="tool in shown" :key="tool.name" class="stack tool" :data-tool="tool.name">
        <div class="row">
          <label v-if="may('admin') && canTick(tool)" class="row pick">
            <input type="checkbox" :checked="isTicked(tool)" @change="tick(tool, ($event.target as HTMLInputElement).checked)" />
            <b class="mono name">{{ visibleLine(tool.name) }}</b>
          </label>
          <b v-else class="mono name">{{ visibleLine(tool.name) }}</b>
          <span class="grow" />
          <button v-if="may('admin') && tool.state === 'on'" type="button" class="button small" :disabled="busy" @click="turnOff(tool)">
            Turn off
          </button>
        </div>
        <div class="row">
          <span class="badge wrap" :class="STATES[tool.state].tone">{{ STATES[tool.state].text }}</span>
          <span class="badge wrap" :class="CLAIMS[tool.claim].tone">{{ CLAIMS[tool.claim].text }}</span>
        </div>
        <span v-if="tool.agreed" class="label">What it says now</span>
        <div class="text description" tabindex="0">{{ visible(tool.description) }}</div>
        <span v-if="isLong(tool.description)" class="muted small">This is a long text: scroll to read all of it.</span>
        <details>
          <summary>Arguments</summary>
          <pre class="text">{{ schema(tool) }}</pre>
        </details>
        <div v-if="tool.agreed" class="stack agreed">
          <span class="label">What you agreed to</span>
          <span class="badge wrap" :class="CLAIMS[tool.agreed.claim].tone">{{ CLAIMS[tool.agreed.claim].text }}</span>
          <div class="text description" tabindex="0">{{ visible(tool.agreed.description) }}</div>
          <details>
            <summary>Arguments you agreed to</summary>
            <pre class="text">{{ schema(tool.agreed) }}</pre>
          </details>
        </div>
      </li>
    </ul>

    <div v-if="may('admin')" class="stack actions-bar">
      <p v-if="dropped" class="note tone-warn" role="status">
        <span>A tool you had ticked changed, so its tick is gone. Read it again.</span>
      </p>
      <p v-if="unsure.length > 0" class="note tone-warn warning" role="alert">
        <TriangleAlert aria-hidden="true" />
        <span>
          {{ unsure.map(t => visibleLine(t.name)).join(', ') }}: the service doesn't say that it only reads.
          Workers use a tool that is on without asking you, so turn it on only if you know that it
          changes and sends nothing.
        </span>
      </p>
      <ErrorNote :error="error" />
      <div class="row">
        <button v-if="readers.length > 0" type="button" class="button small" @click="tickReaders">
          Tick all that say they only read
        </button>
        <span class="grow" />
        <button type="button" class="button primary" :disabled="busy || chosen.length === 0" @click="turnOn">
          Turn on {{ chosen.length }} {{ chosen.length === 1 ? 'tool' : 'tools' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.small { font-size: 12px; }
.tools { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); }
.tool { border-top: 1px solid var(--border); padding-top: var(--space-2); grid-template-columns: minmax(0, 1fr); }
.pick { flex-wrap: nowrap; min-width: 0; cursor: pointer; }
.name { overflow-wrap: anywhere; min-width: 0; unicode-bidi: isolate; }
.wrap { white-space: normal; justify-self: start; }
.text {
  margin: 0; padding: 8px 10px; background: var(--sunken); border-radius: var(--radius);
  white-space: pre-wrap; overflow-wrap: anywhere; max-height: 180px; overflow: auto;
}
.agreed { border-left: 3px solid var(--border-strong); padding-left: var(--space-2); grid-template-columns: minmax(0, 1fr); }
summary { cursor: pointer; font-size: 12px; }
.actions-bar { position: sticky; bottom: 0; background: var(--surface); padding-block: var(--space-2); border-top: 1px solid var(--border); }
.warning { overflow-wrap: anywhere; }
</style>
