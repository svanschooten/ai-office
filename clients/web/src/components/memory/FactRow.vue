<script setup lang="ts">
/** A fact the office remembers of the user, which they can change or remove. */
import type { MemoryFact } from '@svanschooten/ai-office-contract';
import { Pencil } from '@lucide/vue';
import { ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import FactForm from '@/components/memory/FactForm.vue';
import { useAction } from '@/lib/action';

const props = defineProps<{ fact: MemoryFact }>();
const { busy, error, run } = useAction();

/** Undefined while it isn't being changed. */
const text = ref<string>();
function edit() {
  text.value = props.fact.text;
  error.value = null;
}
async function save(written: string) {
  const saved = written === props.fact.text || (await run(() => api.patchMemoryById(props.fact.id, { text: written }), [keys.memory]));
  if (saved) text.value = undefined;
}
async function remove() {
  await api.deleteMemoryById(props.fact.id);
  await run(async () => {}, [keys.memory]);
}
</script>

<template>
  <li class="fact">
    <div v-if="text !== undefined" class="grow stack">
      <FactForm v-model="text" label="Change it to" action="Save" :busy="busy" @save="save">
        <button class="button ghost" type="button" @click="text = undefined">Cancel</button>
      </FactForm>
      <ErrorNote :error="error" />
    </div>
    <template v-else>
      <p class="grow text">{{ fact.text }}</p>
      <div v-if="may('approve')" class="row">
        <button class="button small" type="button" :aria-label="`Edit: ${fact.text}`" @click="edit">
          <Pencil aria-hidden="true" />Edit
        </button>
        <ActionDialog
          label="Remove"
          title="Forget this?"
          description="Workers no longer get it from their next turn on, and its text is erased. What was already made with it stays."
          variant="danger"
          small
          :action="remove"
        >
          <p class="quote">{{ fact.text }}</p>
        </ActionDialog>
      </div>
    </template>
  </li>
</template>

<style scoped>
.fact { display: flex; align-items: flex-start; gap: var(--space-2); padding: 8px 0; flex-wrap: wrap; }
.fact + .fact { border-top: 1px solid var(--border); }
[data-style='retro'] .fact + .fact { border-top: 0; }
.text { margin: 0; flex: 1 1 200px; min-width: 0; overflow-wrap: anywhere; }
</style>
