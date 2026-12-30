<script setup lang="ts">
/**
 * The tools of a connection, with all that a model reads of each. That text is
 * not trusted: it is only ever shown as plain text, hidden characters and all.
 */
import type { McpConnection, McpTool } from '@svanschooten/ai-office-contract';
import { TriangleAlert } from '@lucide/vue';
import { computed, ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import SettingsDialog from '@/components/settings/SettingsDialog.vue';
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
  new: { text: 'off, new', tone: 'tone-muted' },
  changed: { text: 'off, changed since you agreed', tone: 'tone-warn' },
  gone: { text: 'off, the service no longer has it', tone: 'tone-danger' },
} as const;

type Use = 'off' | 'ask' | 'allowed';
const USES: { id: Use; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'ask', label: 'Ask first' },
  { id: 'allowed', label: 'Allowed' },
];
const useOf = (tool: McpTool): Use => (tool.state !== 'on' ? 'off' : tool.ask ? 'ask' : 'allowed');
const badge = (tool: McpTool) => {
  if (tool.state === 'on') return { text: tool.ask ? 'asks first' : 'allowed', tone: 'tone-ok' };
  if (tool.state === 'off') return { text: 'off', tone: 'tone-muted' };
  return STATES[tool.state];
};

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

interface Change {
  tool: McpTool;
  use: Use;
}

/** What setting all tools at once would change. One that changed since you agreed is set by itself, once read. */
const changesFor = (target: (tool: McpTool) => Use): Change[] =>
  props.connection.tools.flatMap(tool => {
    const use = target(tool);
    if (use !== 'off' && (tool.state === 'gone' || tool.state === 'changed')) return [];
    return use === useOf(tool) ? [] : [{ tool, use }];
  });
const bulk = computed(() =>
  [
    { label: 'Everything asks first', changes: changesFor(() => 'ask') },
    { label: 'Reading allowed, the rest asks', changes: changesFor(t => (t.claim === 'reads' ? 'allowed' : 'ask')) },
    { label: 'Everything allowed', changes: changesFor(() => 'allowed') },
    { label: 'All off', changes: changesFor(() => 'off') },
  ]
);
const changed = computed(() => props.connection.tools.filter(t => t.state === 'changed').length);

/** Where it was asked for, to say there what went wrong: a tool, or all of them. */
const at = ref<string>();
/** What waits for a yes: something would be used unseen that doesn't say it only reads. */
const asking = ref<{ changes: Change[]; unsure: McpTool[]; where: string }>();
const open = computed({
  get: () => asking.value !== undefined,
  set: value => {
    if (!value) asking.value = undefined;
  },
});

async function apply(changes: Change[], where: string) {
  at.value = where;
  // The version on screen: what you agree to is what you read
  const tools = changes.map(({ tool, use }) =>
    use === 'off' ? { name: tool.name, on: false } : { name: tool.name, on: true, ask: use === 'ask', version: tool.version }
  );
  await run(() => api.putConnectionsByIdTools(props.connection.id, { tools }), [keys.connections, keys.inbox]);
}

function choose(changes: Change[], where: string) {
  if (busy.value || changes.length === 0) return;
  const unsure = changes.filter(c => c.use === 'allowed' && c.tool.claim !== 'reads').map(c => c.tool);
  if (unsure.length > 0) asking.value = { changes, unsure, where };
  else void apply(changes, where);
}

function confirm() {
  const waiting = asking.value;
  asking.value = undefined;
  if (waiting) void apply(waiting.changes, waiting.where);
}
</script>

<template>
  <div class="stack-3">
    <p class="muted small">
      Each tool is off, asks first, or is allowed. <b>Off:</b> workers don't have it. <b>Ask first:</b>
      each call waits for you, and you see all that it will send. <b>Allowed:</b> workers use it unseen,
      in every project with this connection. Read what a tool says first: a model reads the same text,
      and any of it can steer a worker. What a tool says about only reading was not checked by anyone.
    </p>
    <div v-if="may('admin') && connection.tools.length > 0" class="stack">
      <span class="label">All tools at once</span>
      <div class="row bulk" role="group" aria-label="All tools at once">
        <button
          v-for="all in bulk"
          :key="all.label"
          type="button"
          class="button small"
          :disabled="busy || all.changes.length === 0"
          @click="choose(all.changes, '')"
        >
          {{ all.label }}
        </button>
      </div>
      <span v-if="changed > 0" class="muted small">
        {{ changed }} {{ changed === 1 ? 'tool' : 'tools' }} changed since you agreed. Read what it says now, and set it by itself.
      </span>
      <ErrorNote v-if="at === ''" :error="error" />
    </div>
    <label v-if="searchable" class="field">
      <span class="label">Search the tools</span>
      <input v-model="search" class="input" type="search" />
    </label>
    <p v-if="connection.tools.length === 0" class="muted">This service has no tools.</p>
    <p v-else-if="shown.length === 0" class="muted">No tool matches your search.</p>

    <ul class="tools">
      <li v-for="tool in shown" :key="tool.name" class="stack tool" :data-tool="tool.name">
        <b class="mono name">{{ visibleLine(tool.name) }}</b>
        <div class="row">
          <span v-if="!may('admin') || (tool.state !== 'on' && tool.state !== 'off')" class="badge wrap" :class="badge(tool).tone">{{ badge(tool).text }}</span>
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
        <div v-if="may('admin')" class="segmented use" role="group" :aria-label="`Use of ${visibleLine(tool.name)}`">
          <button
            v-for="use in USES"
            :key="use.id"
            type="button"
            :aria-pressed="useOf(tool) === use.id"
            :aria-disabled="busy"
            :disabled="tool.state === 'gone' && use.id !== 'off'"
            @click="useOf(tool) !== use.id && choose([{ tool, use: use.id }], tool.name)"
          >
            {{ use.label }}
          </button>
        </div>
        <ErrorNote v-if="at === tool.name" :error="error" />
      </li>
    </ul>

    <SettingsDialog v-model:open="open" title="Use without asking?">
      <template v-if="asking">
        <p class="note tone-warn warning">
          <TriangleAlert aria-hidden="true" />
          <span>
            {{ asking.unsure.map(t => visibleLine(t.name)).join(', ') }}:
            the service doesn't say that {{ asking.unsure.length === 1 ? 'it only reads' : 'they only read' }}.
            Allowed means that workers use {{ asking.unsure.length === 1 ? 'it' : 'them' }} unseen, in every
            project with this connection: what they send or change that way, you don't see first.
          </span>
        </p>
        <div class="row">
          <span class="grow" />
          <button type="button" class="button ghost" @click="open = false">Cancel</button>
          <button type="button" class="button danger" @click="confirm">Allow without asking</button>
        </div>
      </template>
    </SettingsDialog>
  </div>
</template>

<style scoped>
.small { font-size: 12px; }
.bulk { flex-wrap: wrap; }
.tools { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); }
.tool { border-top: 1px solid var(--border); padding-top: var(--space-2); grid-template-columns: minmax(0, 1fr); }
.name { overflow-wrap: anywhere; min-width: 0; unicode-bidi: isolate; }
.wrap { white-space: normal; justify-self: start; }
.use { justify-self: start; }
.use button { padding: 7px 14px; }
.use button:disabled { opacity: 0.45; cursor: default; }
.text {
  margin: 0; padding: 8px 10px; background: var(--sunken); border-radius: var(--radius);
  white-space: pre-wrap; overflow-wrap: anywhere; max-height: 180px; overflow: auto;
}
.agreed { border-left: 3px solid var(--border-strong); padding-left: var(--space-2); grid-template-columns: minmax(0, 1fr); }
summary { cursor: pointer; font-size: 12px; }
.warning { overflow-wrap: anywhere; margin: 0; }
</style>
