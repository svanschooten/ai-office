<script setup lang="ts">
/**
 * Pick one of the backends that are set up. A saved one that is gone stays,
 * and says so.
 */
import { computed } from 'vue';
import { useBackends } from '@/api/settings';

const props = defineProps<{
  id?: string | undefined;
  label?: string | undefined;
  /** What having none means; without it one has to be chosen. */
  none?: string | undefined;
  /** One that can't be chosen, as it is being removed. */
  except?: string | undefined;
  disabled?: boolean | undefined;
}>();
const backend = defineModel<string | undefined>({ required: true });

const backends = useBackends();
const ids = computed(() =>
  (backends.data.value ?? []).map(b => b.id).filter(id => id !== props.except)
);
const current = computed(() => backend.value ?? '');
const gone = computed(() => current.value !== '' && !ids.value.includes(current.value));
</script>

<template>
  <select
    :id="id"
    class="select"
    :aria-label="label"
    :value="current"
    :required="none === undefined"
    :disabled="disabled"
    @change="backend = ($event.target as HTMLSelectElement).value"
  >
    <option v-if="none !== undefined || current === ''" value="" :disabled="none === undefined">
      {{ none ?? 'Choose a backend' }}
    </option>
    <option v-if="gone" :value="current">
      {{ current }}{{ backends.data.value ? ' (not set up)' : '' }}
    </option>
    <option v-for="b in ids" :key="b" :value="b">{{ b }}</option>
  </select>
</template>
