<script setup lang="ts">
/** A dialog opened from code: a title, its content and its own buttons. */
import {
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui';

defineProps<{ title: string; description?: string | undefined; wide?: boolean }>();
const open = defineModel<boolean>('open', { required: true });
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="overlay" />
      <DialogContent class="dialog" :class="{ wide }">
        <DialogTitle as="h2">{{ title }}</DialogTitle>
        <DialogDescription v-if="description" class="muted">
          {{ description }}
        </DialogDescription>
        <slot />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.wide { width: min(760px, calc(100vw - 32px)); }
</style>
