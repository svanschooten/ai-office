<script setup lang="ts">
/**
 * A setting that takes one of a few values or something of your own: a list,
 * or a certificate with its key.
 */
import { computed, ref, watch } from 'vue';
import type { Choices } from '@/lib/settings-form';

const props = defineProps<{ id: string; choices: Choices; disabled: boolean }>();
const value = defineModel<unknown>({ required: true });

const NONE = 'none';
const OWN = 'own';

const found = computed(() => {
  if (value.value === undefined) return NONE;
  const index = props.choices.options.findIndex(o => o.value === value.value);
  return index === -1 ? OWN : String(index);
});
/** Chosen, while nothing is filled in yet. */
const own = ref(false);
watch(value, v => {
  if (v !== undefined) own.value = false;
});
const choice = computed({
  get: () => (own.value ? OWN : found.value),
  set: picked => {
    own.value = picked === OWN;
    value.value =
      picked === OWN || picked === NONE
        ? undefined
        : props.choices.options[Number(picked)]?.value;
  },
});

// As typed: an empty line is only taken out of the value
const text = ref('');
const lines = (input: string) => input.split('\n').map(l => l.trim()).filter(l => l !== '');
watch(
  value,
  v => {
    const now = Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : [];
    if (JSON.stringify(now) !== JSON.stringify(lines(text.value))) text.value = now.join('\n');
  },
  { immediate: true }
);
function typed(input: string) {
  text.value = input;
  const list = lines(input);
  if (list.length === 0) own.value = true;
  value.value = list.length === 0 ? undefined : list;
}

const fields = computed(() =>
  typeof value.value === 'object' && value.value !== null
    ? (value.value as Record<string, string | undefined>)
    : {}
);
function setField(name: string, input: string) {
  const next = { ...fields.value, [name]: input === '' ? undefined : input };
  const empty = Object.values(next).every(v => v === undefined);
  if (empty) own.value = true;
  value.value = empty ? undefined : next;
}
</script>

<template>
  <select :id="id" v-model="choice" class="select" :aria-describedby="`${id}-hint`" :disabled="disabled">
    <option :value="NONE">Not set</option>
    <option v-for="(o, i) in choices.options" :key="i" :value="String(i)">{{ o.label }}</option>
    <option v-if="choices.own || choice === OWN" :value="OWN" :disabled="!choices.own">
      {{ choices.own ?? `Set in config.yaml: ${String(value)}` }}
    </option>
  </select>
  <template v-if="choice === OWN && choices.own">
    <template v-if="choices.fields">
      <input
        v-for="(label, name) in choices.fields"
        :id="`${id}-${name}`"
        :key="name"
        class="input mono"
        :value="fields[name] ?? ''"
        :placeholder="label"
        :aria-label="label"
        :disabled="disabled"
        @input="setField(String(name), ($event.target as HTMLInputElement).value)"
      />
    </template>
    <textarea
      v-else
      :id="`${id}-own`"
      class="textarea mono"
      rows="3"
      placeholder="One per line"
      :aria-label="choices.own"
      :value="text"
      :disabled="disabled"
      @input="typed(($event.target as HTMLTextAreaElement).value)"
    />
  </template>
</template>
