<script setup lang="ts">
/** A dialog opened from code: a title, its content and its own buttons. */
import { X } from '@lucide/vue';
import {
  DialogClose,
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
        <div class="dialog-body">
          <DialogDescription v-if="description" class="muted">
            {{ description }}
          </DialogDescription>
          <slot />
        </div>
        <!-- Last, so that the first field gets the focus -->
        <DialogClose class="button ghost dialog-close" type="button" title="Close">
          <X aria-hidden="true" /><span class="sr-only">Close</span>
        </DialogClose>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>

<style scoped>
.wide { width: min(760px, calc(100vw - 32px)); }
</style>
