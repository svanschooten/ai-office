<script setup lang="ts">
/** The meters: how much of its budget each project used, and what one may spend. */
import type { Project } from '@ai-office/contract';
import { ArrowRight, Pause } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { useUsages } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import ProjectPause from '@/components/project/ProjectPause.vue';
import ProjectSpend from '@/components/project/ProjectSpend.vue';
import StateBadge from '@/components/StateBadge.vue';
import { amount, projectLevel, shareOf, tightest, TONES } from '@/lib/budget';
import { tokens } from '@/lib/format';
import { projectLook } from '@/lib/states';
import { personById, projectFloorId, projectsOf, type Building } from '../model';
import ProjectLines from './ProjectLines.vue';

const props = defineProps<{ building: Building; /** The project whose meter was clicked. */ first?: string | undefined }>();
const emit = defineEmits<{ go: [floor: string] }>();

const projects = computed(() => projectsOf(props.building));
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

const lineOf = ({ id }: Project) => lines.value.find(l => l.project.id === id)!;

const chosen = ref(props.first);
watch(() => props.first, id => (chosen.value = id));
const open = computed(() => lines.value.find(l => l.project.id === chosen.value));
const nameOf = (worker: string) => personById(props.building, worker)?.person.name;

const error = ref<unknown>(null);
watch(chosen, () => (error.value = null));
const ranOut = (p: Project) => p.status === 'paused' && p.pauseReason === 'budget';
</script>

<template>
  <p v-if="lines.length === 0" class="empty">There is no project to meter yet.</p>
  <ProjectLines v-else v-model="chosen" :projects="projects">
    <template #line="{ project }">
      <StateBadge :look="projectLook(project.status)" />
      <span class="used" :class="[lineOf(project).level === 'none' ? 'muted' : 'badge', `tone-${TONES[lineOf(project).level]}`]">{{ lineOf(project).used }}</span>
    </template>
    <template v-if="open" #default="{ project }">
      <div v-if="ranOut(project)" class="note tone-paused">
        <Pause aria-hidden="true" />
        <span class="grow">Paused because its budget ran out. Raise the limit, then resume it.</span>
        <ProjectPause :project="project" small @failed="error = $event" />
      </div>
      <ErrorNote :error="error" />
      <ProjectSpend :project="project" :usage="open.usage" :name-of="nameOf" />
      <div class="row">
        <button type="button" class="button small" @click="emit('go', projectFloorId(project.id))">To its floor</button>
        <RouterLink :to="`/projects/${project.id}`" class="button small">Project page<ArrowRight aria-hidden="true" /></RouterLink>
      </div>
    </template>
  </ProjectLines>
</template>

<style scoped>
.used { margin-left: auto; white-space: nowrap; }
</style>
