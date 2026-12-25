<script setup lang="ts">
/** What a change of the settings lets workers do, to agree to before it is saved. */
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui';

defineProps<{ risks: readonly { path: string; message: string }[] }>();
const emit = defineEmits<{ agree: []; cancel: [] }>();
</script>

<template>
  <DialogRoot :open="risks.length > 0" @update:open="open => open || emit('cancel')">
    <DialogPortal>
      <DialogOverlay class="overlay" />
      <DialogContent class="dialog">
        <DialogTitle as="h2">Give workers more reach?</DialogTitle>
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
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.risks { display: grid; gap: var(--space-3); padding: 0; margin: var(--space-3) 0; list-style: none; }
.risks li { display: grid; gap: 4px; overflow-wrap: anywhere; }
</style>
