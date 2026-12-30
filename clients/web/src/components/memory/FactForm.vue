<script setup lang="ts">
/** The text of a fact: a new one, or another text for one. */
import { computed } from 'vue';
import { asFact, FACT_LENGTH, fits } from '@/lib/memory';

const props = defineProps<{ label: string; action: string; busy: boolean; placeholder?: string }>();
const text = defineModel<string>({ required: true });
const emit = defineEmits<{ save: [text: string] }>();

const length = computed(() => asFact(text.value).length);
function save() {
  if (!props.busy && fits(text.value)) emit('save', asFact(text.value));
}
</script>

<template>
  <form class="stack" novalidate @submit.prevent="save">
    <label class="field">
      <span class="label">{{ label }}</span>
      <textarea v-model="text" class="textarea" rows="2" :placeholder="placeholder" @keydown.enter.exact.prevent="save" />
      <span v-if="length > FACT_LENGTH - 60" class="hint" :class="{ over: length > FACT_LENGTH }">
        {{ length }} of at most {{ FACT_LENGTH }} characters
      </span>
    </label>
    <div class="row">
      <button class="button primary" type="submit" :disabled="busy || !fits(text)">{{ action }}</button>
      <slot />
    </div>
  </form>
</template>

<style scoped>
.textarea { min-height: 52px; }
.over { color: var(--danger-fg); }
</style>
