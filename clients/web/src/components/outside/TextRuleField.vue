<script setup lang="ts">
/** Which models may get the text of something new; the office's setting when nothing is chosen. */
import { TEXT_RULES, type TextRule } from '@/lib/text-rule';

const rule = defineModel<TextRule | ''>({ required: true });
</script>

<template>
  <label class="field">
    <span class="label">Which models may get its text</span>
    <select v-model="rule" class="select" name="text-rule">
      <option value="">As set for the office</option>
      <option v-for="r in TEXT_RULES" :key="r.value" :value="r.value">{{ r.label }}</option>
    </select>
    <span class="hint">Local models run on your computer or network; private ones are those marked so in Settings, Backends. The web and connections are apart, under From outside.</span>
  </label>
</template>
