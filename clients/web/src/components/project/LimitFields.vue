<script setup lang="ts">
/** What a small job or a change may use, in dollars or tokens: both optional. */
import type { TypedLimits } from '@/lib/result';

defineProps<{ label: string; problem?: string | undefined }>();
const typed = defineModel<TypedLimits>({ required: true });
</script>

<template>
  <fieldset>
    <legend class="label">{{ label }}</legend>
    <div class="limits">
      <label class="field"><span class="muted">Dollars</span><input v-model="typed.cost" class="input mono" type="text" inputmode="decimal" /></label>
      <label class="field"><span class="muted">Tokens</span><input v-model="typed.tokens" class="input mono" type="text" inputmode="numeric" /></label>
    </div>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  </fieldset>
</template>

<style scoped>
fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
legend { padding: 0; margin-bottom: 6px; }
.limits { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); }
.problem { margin: 8px 0 0; font-size: 13px; color: var(--danger-fg); }
</style>
