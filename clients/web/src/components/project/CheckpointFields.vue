<script setup lang="ts">
/** When a checkpoint comes, and whether the work waits at it. */
import { KINDS, type TypedCheckpoint } from '@/lib/checkpoints';

/** `fixed` for one that exists: its kind stays. */
defineProps<{ fixed?: boolean }>();
const typed = defineModel<TypedCheckpoint>({ required: true });
const change = (what: Partial<TypedCheckpoint>) => (typed.value = { ...typed.value, ...what });
</script>

<template>
  <label v-if="!fixed" class="field">
    <span class="label">When do you want to look?</span>
    <select class="select" :value="typed.kind" @change="change({ kind: ($event.target as HTMLSelectElement).value as TypedCheckpoint['kind'] })">
      <option v-for="{ kind, label } in KINDS" :key="kind" :value="kind">{{ label }}</option>
    </select>
  </label>
  <label v-if="typed.kind === 'own'" class="field">
    <span class="label">In your words</span>
    <input
      class="input"
      maxlength="1000"
      placeholder="The outline of the report is ready"
      :value="typed.text"
      @input="change({ text: ($event.target as HTMLInputElement).value })"
    />
  </label>
  <label v-if="typed.kind === 'cost'" class="field">
    <span class="label">Dollars spent</span>
    <input class="input mono" inputmode="decimal" :value="typed.amount" @input="change({ amount: ($event.target as HTMLInputElement).value })" />
  </label>
  <label class="row">
    <input type="checkbox" :checked="typed.approval" @change="change({ approval: ($event.target as HTMLInputElement).checked })" />
    The work waits for my answer
  </label>
</template>
