<script setup lang="ts">
/** What a change of the settings lets workers or others do, to agree to before it is saved. */
import { computed } from 'vue';
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui';

const props = defineProps<{ risks: readonly { path: string; message: string }[] }>();
/** The server's settings are about others, the rest about workers. */
const server = computed(() => props.risks.some(r => r.path.startsWith('server.')));
const title = computed(() => {
  if (props.risks.every(r => r.path.startsWith('backups.'))) return 'Put backups there?';
  return server.value ? 'Open the office further?' : 'Give workers more reach?';
});
const emit = defineEmits<{ agree: []; cancel: [] }>();
</script>

<template>
  <DialogRoot :open="risks.length > 0" @update:open="open => open || emit('cancel')">
    <DialogPortal>
      <DialogOverlay class="overlay" />
      <DialogContent class="dialog">
        <DialogTitle as="h2">{{ title }}</DialogTitle>
        <div class="dialog-body">
          <DialogDescription class="muted">
            Nothing is saved until you agree to all of this.
          </DialogDescription>
          <ul class="risks">
            <li v-for="risk in risks" :key="risk.path">
              <code>{{ risk.path }}</code>
              <span>{{ risk.message }}</span>
            </li>
          </ul>
          <div class="actions">
            <button class="button ghost" type="button" @click="emit('cancel')">Go back</button>
            <button class="button danger" type="button" @click="emit('agree')">Agree and save</button>
          </div>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.risks { display: grid; gap: var(--space-3); padding: 0; margin: var(--space-3) 0; list-style: none; }
.risks li { display: grid; gap: 4px; overflow-wrap: anywhere; }
</style>
