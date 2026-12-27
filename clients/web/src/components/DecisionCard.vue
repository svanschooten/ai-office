<script setup lang="ts">
/** A project whose team or plan waits for the user's decision, in the inbox. */
import type { Project } from '@svanschooten/ai-office-contract';
import { ArrowRight } from '@lucide/vue';
import { RouterLink } from 'vue-router';
import StateBadge from '@/components/StateBadge.vue';
import { projectLook } from '@/lib/states';

/** `inside` the building: it is made on the project's floor, so it emits that instead of leaving for the page. */
defineProps<{ project: Project; inside?: boolean }>();
const emit = defineEmits<{ decide: [] }>();
</script>

<template>
  <component
    :is="inside ? 'button' : RouterLink"
    v-bind="inside ? { type: 'button' } : { to: `/projects/${project.id}` }"
    class="panel decision"
    @click="inside && emit('decide')"
  >
    <StateBadge :look="projectLook(project.status)" solid />
    <div class="grow">
      <h3>{{ project.name ?? project.id }}</h3>
      <p class="muted">
        {{
          project.status === 'proposed'
            ? 'The CEO proposes a team. Review it before work starts.'
            : 'The team has a plan. Approve it to start the work.'
        }}
      </p>
    </div>
    <ArrowRight aria-hidden="true" class="go" />
  </component>
</template>

<style scoped>
.decision { display: flex; text-align: left; color: inherit; font: inherit; cursor: pointer; gap: var(--space-3); align-items: center; }
.decision .go { width: 18px; height: 18px; color: var(--text-muted); }
</style>
