<script setup lang="ts">
import { useQueryClient } from '@tanstack/vue-query';
import { computed, ref, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { usePositions } from '@/api/queries';
import { useCeoModel, useMessageTemplates } from '@/api/settings';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import { modelSource } from '@/lib/model-source';
import { humanize } from '@/lib/settings-form';
import MessageTemplateEditor from './MessageTemplateEditor.vue';
import PositionEditor from './PositionEditor.vue';

const positions = usePositions();
const messages = useMessageTemplates();

type Selected = { kind: 'position' | 'message' | 'new'; id: string };
const selected = ref<Selected | undefined>(undefined);

const positionList = computed(() =>
  [...(positions.data.value?.values() ?? [])].sort((a, b) => a.name.localeCompare(b.name))
);

// Something to look at from the start
watch(
  positionList,
  list => {
    if (selected.value === undefined && list[0] !== undefined) {
      selected.value = { kind: 'position', id: list[0].id };
    }
  },
  { immediate: true }
);

// An office from before 0.9.0 keeps the shipped positions on their model
const ceo = useCeoModel();
const kept = computed(() => positionList.value.find(p => p.modelKept));
const follows = computed(() => ceo.data.value?.ceo);
const client = useQueryClient();
async function follow() {
  await api.patchSettings({ kept_models: { positions: null } });
  await Promise.all(
    [keys.positions, keys.settings].map(key => client.invalidateQueries({ queryKey: [...key] }))
  );
}

const is = (kind: Selected['kind'], id: string) =>
  selected.value?.kind === kind && selected.value.id === id;
</script>

<template>
  <div class="templates tab-panel">
    <aside class="stack-3">
      <section class="stack">
        <div class="row">
          <h2 class="grow">Positions</h2>
          <button class="button small" type="button" @click="selected = { kind: 'new', id: '' }">
            New
          </button>
        </div>
        <ErrorNote :error="positions.error.value" />
        <div v-if="kept && follows?.backend" class="note tone-warn small stack">
          <span>The shipped positions still run {{ kept.model }} on {{ kept.backend }}.</span>
          <ActionDialog
            label="Follow the CEO"
            title="Let the positions follow the CEO?"
            :description="`New hires in the shipped positions would run ${follows.model} on ${follows.backend}, and so would lessons and summaries for which no model is named. Your own templates and the workers you have keep theirs. With a cloud service this costs money and sends the text of your projects to it.`"
            confirm="Follow the CEO"
            small
            :action="follow"
          />
        </div>
        <nav class="list" aria-label="Positions">
          <button
            v-for="p in positionList"
            :key="p.id"
            type="button"
            class="item"
            :aria-current="is('position', p.id)"
            @click="selected = { kind: 'position', id: p.id }"
          >
            <span class="grow">
              {{ p.name }}
              <small class="muted source">{{ modelSource(p, follows) }}</small>
            </span>
            <span v-if="p.level !== 'builtin'" class="badge tone-accent">{{ p.level }}</span>
            <span v-if="p.warnings.length" class="badge tone-warn" :title="p.warnings.join('\n')">!</span>
          </button>
        </nav>
      </section>
      <section class="stack">
        <h2>Messages</h2>
        <ErrorNote :error="messages.error.value" />
        <p v-for="bad in messages.data.value?.invalid ?? []" :key="bad.file" class="note tone-danger small">
          <span><code>{{ bad.file }}</code>: {{ bad.error }}</span>
        </p>
        <nav class="list" aria-label="Message templates">
          <button
            v-for="m in messages.data.value?.items ?? []"
            :key="m.id"
            type="button"
            class="item"
            :aria-current="is('message', m.id)"
            @click="selected = { kind: 'message', id: m.id }"
          >
            <span class="grow">{{ humanize(m.id) }}</span>
            <span v-if="m.level === 'user'" class="badge tone-accent">yours</span>
          </button>
        </nav>
      </section>
    </aside>
    <div class="editor">
      <PositionEditor
        v-if="selected?.kind === 'position' || selected?.kind === 'new'"
        :id="selected.kind === 'new' ? undefined : selected.id"
        :key="`${selected.kind}:${selected.id}`"
        @created="id => (selected = { kind: 'position', id })"
      />
      <MessageTemplateEditor
        v-else-if="selected?.kind === 'message'"
        :id="selected.id"
        :key="selected.id"
      />
      <p v-else class="empty">Pick a template.</p>
    </div>
  </div>
</template>

<style scoped>
.source { display: block; overflow-wrap: anywhere; }
.templates { display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: var(--space-4); align-items: start; }
.list { display: grid; gap: 2px; }
.item {
  display: flex; align-items: center; gap: 6px; text-align: left; padding: 6px 10px;
  border: 0; border-radius: var(--radius); background: none; color: var(--text); cursor: pointer;
  font: 500 13px/18px var(--font-ui);
}
.item:hover { background: color-mix(in srgb, var(--accent-fill) 8%, transparent); }
.item[aria-current='true'] { background: color-mix(in srgb, var(--accent-fill) 16%, transparent); color: var(--accent-fg); font-weight: 600; }
.small { font-size: 12px; }
@media (max-width: 900px) {
  .templates { grid-template-columns: minmax(0, 1fr); }
}
</style>
