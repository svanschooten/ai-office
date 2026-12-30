<script setup lang="ts">
/**
 * A button that asks before it acts: what will happen, and a reason where
 * one is wanted. Stays open with the error if the action fails.
 */
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
} from 'reka-ui';
import { ref } from 'vue';
import ErrorNote from './ErrorNote.vue';

const props = withDefaults(
  defineProps<{
    label: string;
    title: string;
    description?: string | undefined;
    confirm?: string | undefined;
    /** What the button that does nothing says. */
    dismiss?: string;
    /** The trigger's and the confirm button's look. */
    variant?: 'primary' | 'ok' | 'danger' | 'plain';
    small?: boolean;
    /** Ask for a reason: required, optional or not at all. */
    reason?: 'required' | 'optional' | 'none';
    disabled?: boolean;
    action: (reason: string) => Promise<unknown>;
  }>(),
  {
    description: undefined,
    confirm: undefined,
    dismiss: 'Cancel',
    variant: 'plain',
    small: false,
    reason: 'none',
    disabled: false,
  }
);

const open = ref(false);
const text = ref('');
const busy = ref(false);
const error = ref<unknown>(null);

function reset(value: boolean) {
  open.value = value;
  if (value) {
    text.value = '';
    error.value = null;
  }
}

async function run() {
  busy.value = true;
  error.value = null;
  try {
    await props.action(text.value.trim());
    open.value = false;
  } catch (e) {
    error.value = e;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <DialogRoot :open="open" @update:open="reset">
    <DialogTrigger
      class="button"
      :class="[variant === 'plain' ? '' : variant, { small }]"
      :disabled="disabled"
    >
      <slot name="icon" />{{ label }}
    </DialogTrigger>
    <DialogPortal>
      <DialogOverlay class="overlay" />
      <DialogContent class="dialog">
        <DialogTitle as="h2">{{ title }}</DialogTitle>
        <div class="dialog-body">
          <DialogDescription v-if="description" class="muted">
            {{ description }}
          </DialogDescription>
          <slot />
          <form class="stack-3" @submit.prevent="run">
            <label v-if="reason !== 'none'" class="field">
              <span class="label">
                Reason{{ reason === 'optional' ? ' (optional)' : '' }}
              </span>
              <textarea
                v-model="text"
                class="textarea"
                :required="reason === 'required'"
              />
            </label>
            <ErrorNote :error="error" />
            <div class="actions">
              <DialogClose class="button ghost" type="button">{{ dismiss }}</DialogClose>
              <button
                class="button"
                :class="variant === 'plain' ? 'primary' : variant"
                type="submit"
                :disabled="busy || (reason === 'required' && text.trim() === '')"
              >
                {{ confirm ?? label }}
              </button>
            </div>
          </form>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
