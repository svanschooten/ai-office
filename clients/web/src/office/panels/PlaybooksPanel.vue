<script setup lang="ts">
/** The playbooks shelf: how the office wants a kind of work done, as its workers read it. */
import { computed, ref, watch } from 'vue';
import { may } from '@/api/client';
import { usePlaybook, usePlaybooks } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import FoldLines from './FoldLines.vue';

const props = defineProps<{ /** The one that was clicked. */ first?: string | undefined }>();
const chosen = ref(props.first);
watch(() => props.first, id => (chosen.value = id));

const admin = may('admin');
const playbooks = usePlaybooks(admin);
const all = computed(() => playbooks.data.value ?? []);
const open = usePlaybook(chosen);
const LEVELS: Record<string, string> = { builtin: 'Built in', user: 'Your own' };
</script>

<template>
  <p v-if="!admin" class="empty">The playbooks take a token with the <code>admin</code> scope.</p>
  <template v-else>
    <ErrorNote :error="playbooks.error.value" />
    <p v-if="playbooks.data.value && all.length === 0" class="empty">There are no playbooks.</p>
    <FoldLines v-model="chosen" :lines="all">
      <template #line="{ at }">
        <span class="muted level">{{ LEVELS[all[at]!.level] ?? all[at]!.level }}</span>
      </template>
      <template #default="{ at }">
        <p class="muted when">{{ all[at]!.when }}</p>
        <ErrorNote :error="open.error.value" />
        <p v-if="open.isLoading.value" class="muted when">Loading…</p>
        <MarkdownText v-if="open.data.value" :source="open.data.value.body" />
        <p class="muted when">Version {{ all[at]!.version }}, <code>{{ all[at]!.file }}</code></p>
      </template>
    </FoldLines>
  </template>
</template>

<style scoped>
.level { margin-left: auto; white-space: nowrap; }
.when { margin: 0; overflow-wrap: anywhere; }
</style>
