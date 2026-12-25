<script setup lang="ts">
/** The meters: how much of its budget each project used, and what one may spend. */
import type { Project } from '@ai-office/contract';
import { ArrowRight, Pause, Play } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useUsages } from '@/api/queries';
import BudgetForm from '@/components/project/BudgetForm.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import SpendMeters from '@/components/SpendMeters.vue';
import StateBadge from '@/components/StateBadge.vue';
import { useAction } from '@/lib/action';
import { amount, projectLevel, shareOf, tightest, TONES } from '@/lib/budget';
import { cost, tokens } from '@/lib/format';
import { projectLook } from '@/lib/states';
import { personById, projectFloorId, projectName, type Building } from '../model';

const props = defineProps<{ building: Building; /** The project whose meter was clicked. */ first?: string | undefined }>();
const emit = defineEmits<{ go: [floor: string] }>();

const projects = computed(() => props.building.floors.flatMap(f => (f.project === undefined ? [] : [f.project])));
const usages = useUsages(() => projects.value.map(p => p.id));
const lines = computed(() =>
  projects.value.map(project => {
    const usage = usages.value.get(project.id);
    const spend = tightest(usage?.budget?.spent ?? []);
    const level = projectLevel(usage, project);
    const used =
      usage === undefined
        ? '…'
        : spend === undefined
          ? `${tokens(usage.totals.inputTokens + usage.totals.outputTokens)} tokens, no budget`
          : `${Math.round(shareOf(spend) * 100)}% of ${amount(spend.scope, spend.limit)}${spend.scope.endsWith('tokens') ? ' tokens' : ''}`;
    return { project, usage, level, used };
  })
);

const chosen = ref(props.first);
watch(() => props.first, id => (chosen.value = id));
const open = computed(() => lines.value.find(l => l.project.id === chosen.value));
const facts = computed(() => {
  const t = open.value?.usage?.totals;
  return t === undefined
    ? []
    : [
        ['Cost', cost(t.cost)],
        ['Tokens in', tokens(t.inputTokens)],
        ['Tokens out', tokens(t.outputTokens)],
        ['Model calls', tokens(t.calls)],
      ];
});
const nameOf = (worker: string) => personById(props.building, worker)?.person.name;

const { busy, error, run } = useAction();
watch(chosen, () => (error.value = null));
const ranOut = (p: Project) => p.status === 'paused' && p.pauseReason === 'budget';
const resume = ({ id }: Project) =>
  run(() => api.postProjectsByIdResume(id), [keys.project(id), keys.projects, keys.snapshot]);
</script>

<template>
  <p v-if="lines.length === 0" class="empty">There is no project to meter yet.</p>
  <ul v-else class="lines">
    <li v-for="{ project, level, used } in lines" :key="project.id">
      <button type="button" class="line" :aria-expanded="chosen === project.id" @click="chosen = chosen === project.id ? undefined : project.id">
        <b>{{ projectName(project) }}</b>
        <StateBadge :look="projectLook(project.status)" />
        <span class="used" :class="[level === 'none' ? 'muted' : 'badge', `tone-${TONES[level]}`]">{{ used }}</span>
      </button>
      <div v-if="open?.project.id === project.id" class="open stack-3">
        <div v-if="ranOut(project)" class="note tone-paused">
          <Pause aria-hidden="true" />
          <span class="grow">Paused because its budget ran out. Raise the limit, then resume it.</span>
          <button v-if="may('interact')" type="button" class="button small" :disabled="busy" @click="resume(project)"><Play aria-hidden="true" />Resume</button>
        </div>
        <ErrorNote :error="error" />
        <SpendMeters v-if="open.usage?.budget" :spent="open.usage.budget.spent" :name-of="nameOf" />
        <dl class="facts">
          <div v-for="[label, value] in facts" :key="label"><dt class="label">{{ label }}</dt><dd class="mono">{{ value }}</dd></div>
        </dl>
        <BudgetForm :project="project" :limit="open.usage?.budget?.limit" :spent="open.usage?.budget?.spent" />
        <div class="row">
          <button type="button" class="button small" @click="emit('go', projectFloorId(project.id))">To its floor</button>
          <RouterLink :to="`/projects/${project.id}`" class="button small">Project page<ArrowRight aria-hidden="true" /></RouterLink>
        </div>
      </div>
    </li>
  </ul>
</template>

<style scoped>
.lines { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.line {
  width: 100%; display: flex; align-items: center; gap: 10px; padding: 7px 10px; cursor: pointer; text-align: left;
  background: none; color: var(--text); border: 1px solid var(--border); border-radius: var(--radius); font: 400 13px/18px var(--font-ui);
}
.line:hover { border-color: var(--border-strong); }
.line[aria-expanded='true'] { border-color: var(--accent-fg); }
.line b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.used { margin-left: auto; white-space: nowrap; }
.open { padding: var(--space-3); }
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: var(--space-3); margin: 0; }
.facts dd { margin: 0; }
</style>
