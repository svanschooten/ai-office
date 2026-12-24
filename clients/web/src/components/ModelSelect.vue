<script setup lang="ts">
/**
 * Pick one of the models a backend lists, or type another: the backend may
 * be off, or not list them all. A model it doesn't list stays, and says so.
 */
import { computed, nextTick, ref, watch } from 'vue';
import { describeError } from '@/api/client';
import { useBackends, useModels } from '@/api/settings';

const props = defineProps<{
  /** Whose models to list; without one the name is typed. */
  backend: string | undefined;
  id?: string | undefined;
  label?: string | undefined;
  /** What having none means; without it one has to be chosen. */
  none?: string | undefined;
  disabled?: boolean | undefined;
}>();
const model = defineModel<string | undefined>({ required: true });

/** The entry for a name of your own. */
const OTHER = '\u0000other';

const backends = useBackends();
const known = computed(() =>
  backends.data.value?.some(b => b.id === props.backend) ? props.backend : undefined
);
const models = useModels(known);
const listed = computed(() => models.data.value ?? []);
const current = computed(() => model.value ?? '');

const other = ref(false);
let typed: string | undefined;
const input = ref<HTMLInputElement>();
watch(() => props.backend, () => (other.value = false));
// Set from elsewhere, as by "Discard"
watch(model, value => {
  if (value !== typed) other.value = false;
});

/** Nothing to pick from: only the text field is left. */
const typing = computed(
  () => !models.isLoading.value && !backends.isLoading.value && listed.value.length === 0
);
const missing = computed(
  () =>
    listed.value.length > 0 &&
    current.value !== '' &&
    !listed.value.some(m => m.id === current.value)
);
const hint = computed(() => {
  if (props.disabled === true) return undefined;
  if (models.isLoading.value) return 'Asking the backend for its models…';
  if (known.value !== undefined && models.error.value) {
    return `${known.value} can't list its models now, so type the name: ${describeError(models.error.value)}`;
  }
  if (known.value !== undefined && typing.value) {
    return `${known.value} lists no models, so type the name.`;
  }
  return missing.value ? `${known.value} doesn't list ${current.value}.` : undefined;
});

function pick(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  other.value = value === OTHER;
  if (!other.value) {
    model.value = value;
    return;
  }
  // The name stays, to change a part of it
  typed = model.value;
  void nextTick(() => {
    input.value?.focus();
    input.value?.select();
  });
}
function type(event: Event) {
  typed = (event.target as HTMLInputElement).value;
  model.value = typed;
}
</script>

<template>
  <div class="model">
    <select
      v-if="!typing"
      :id="id"
      class="select"
      :aria-label="label"
      :value="other ? OTHER : current"
      :required="none === undefined"
      :disabled="disabled"
      @change="pick"
    >
      <option v-if="none !== undefined || current === ''" value="" :disabled="none === undefined">
        {{ none ?? 'Choose a model' }}
      </option>
      <option v-if="current !== '' && !listed.some(m => m.id === current)" :value="current">
        {{ current }}{{ missing ? ' (not listed)' : '' }}
      </option>
      <option v-for="m in listed" :key="m.id" :value="m.id">
        {{ m.name === m.id ? m.id : `${m.id} — ${m.name}` }}
      </option>
      <option :value="OTHER">Another…</option>
    </select>
    <input
      v-if="typing || other"
      :id="typing ? id : undefined"
      ref="input"
      class="input mono"
      :aria-label="typing ? label : `${label ?? 'Model'}, another`"
      :placeholder="none ?? 'Model'"
      :value="current"
      :required="none === undefined"
      :disabled="disabled"
      @input="type"
    />
    <span v-if="hint" class="hint muted" role="status">{{ hint }}</span>
  </div>
</template>

<style scoped>
.model { display: grid; gap: 4px; min-width: 0; }
.hint { font-size: 11px; overflow-wrap: anywhere; }
</style>
