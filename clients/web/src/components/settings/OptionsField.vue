<script setup lang="ts">
/** Pick any of a list, each with what it does. */
import { computed } from 'vue';
import { humanize, type Option } from '@/lib/settings-form';

const props = defineProps<{ id: string; options: readonly Option[]; disabled?: boolean | undefined }>();
const chosen = defineModel<string[]>({ required: true });

/** Those to choose; one that comes by itself only while it is listed. */
const groups = computed(() => {
  const byGroup = new Map<string, Option[]>();
  const known = new Set(props.options.map(o => o.value));
  const shown: Option[] = [
    ...props.options.filter(o => o.granted === undefined || chosen.value.includes(o.value)),
    ...chosen.value
      .filter(value => !known.has(value))
      .map(value => ({ value, description: 'There is none by this name' })),
  ];
  for (const option of shown) {
    const group = option.group ?? '';
    byGroup.set(group, [...(byGroup.get(group) ?? []), option]);
  }
  return [...byGroup];
});
const granted = computed(() => {
  const byWhen = new Map<string, string[]>();
  for (const { granted: when, value } of props.options) {
    if (when !== undefined) byWhen.set(when, [...(byWhen.get(when) ?? []), value]);
  }
  return [...byWhen];
});

function toggle(value: string, on: boolean) {
  chosen.value = on ? [...chosen.value, value] : chosen.value.filter(v => v !== value);
}
</script>

<template>
  <div class="options" role="group" :aria-labelledby="`${id}-label`">
    <div v-for="[group, items] in groups" :key="group" class="options-group">
      <span v-if="group" class="label">{{ humanize(group) }}</span>
      <label v-for="o in items" :key="o.value" class="option">
        <input
          type="checkbox"
          :value="o.value"
          :checked="chosen.includes(o.value)"
          :disabled="disabled"
          @change="toggle(o.value, ($event.target as HTMLInputElement).checked)"
        />
        <span>
          <span class="mono">{{ o.value }}</span>
          <span v-if="o.description" class="muted what about">{{ o.description }}</span>
        </span>
      </label>
    </div>
    <p v-if="granted.length" class="muted what">
      These come without being listed:
      <template v-for="([when, values], i) in granted" :key="when">
        {{ i ? ' · ' : ' ' }}<b>{{ humanize(when) }}</b> {{ values.join(', ') }}
      </template>
    </p>
  </div>
</template>

<style scoped>
.options { display: grid; gap: var(--space-2); }
.options-group { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 4px var(--space-3); }
.options-group .label { grid-column: 1 / -1; }
.option { display: flex; gap: 8px; align-items: baseline; cursor: pointer; }
.what { font-size: 12px; margin: 0; }
.about { margin-left: 6px; }
</style>
