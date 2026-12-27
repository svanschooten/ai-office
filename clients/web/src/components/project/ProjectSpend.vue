<script setup lang="ts">
/** What a project used, how near its limits that is, and changing those. */
import type { Project, Usage } from '@svanschooten/ai-office-contract';
import { computed } from 'vue';
import BudgetForm from '@/components/project/BudgetForm.vue';
import SpendMeters from '@/components/SpendMeters.vue';
import { cost, tokens } from '@/lib/format';

const props = defineProps<{
  project: Pick<Project, 'id' | 'status' | 'budget'>;
  usage: Usage | undefined;
  nameOf: (worker: string) => string | undefined;
}>();

const facts = computed(() => {
  const t = props.usage?.totals;
  return t === undefined
    ? []
    : [
        ['Cost', cost(t.cost)],
        ['Tokens in', tokens(t.inputTokens)],
        ['Tokens out', tokens(t.outputTokens)],
        ['Model calls', tokens(t.calls)],
      ];
});
</script>

<template>
  <SpendMeters v-if="usage?.budget" :spent="usage.budget.spent" :name-of="nameOf" />
  <dl v-if="facts.length > 0" class="fact-tiles">
    <div v-for="[label, value] in facts" :key="label"><dt class="label">{{ label }}</dt><dd class="mono">{{ value }}</dd></div>
  </dl>
  <BudgetForm :project="project" :limit="usage?.budget?.limit" :spent="usage?.budget?.spent" />
</template>
