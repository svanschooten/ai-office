<script setup lang="ts">
/** The benches: what the checks found of each project's handed-in work. */
import type { Project } from '@ai-office/contract';
import { ArrowRight } from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { useTasksOf } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import TaskChecks from '@/components/project/TaskChecks.vue';
import RelTime from '@/components/RelTime.vue';
import StateBadge from '@/components/StateBadge.vue';
import { projectLook, TASK_COLUMNS } from '@/lib/states';
import { personById, projectFloorId, projectsOf, type Building } from '../model';
import { checkedOf, failingOf, verdictOf, type Verdict } from '../signs';
import ProjectLines from './ProjectLines.vue';

const props = defineProps<{ building: Building; /** The project whose bench was clicked. */ first?: string | undefined }>();
const emit = defineEmits<{ go: [floor: string] }>();

const projects = computed(() => projectsOf(props.building));
const { tasks: boards, errors } = useTasksOf(() => projects.value.map(p => p.id));
const chosen = ref(props.first);
watch(() => props.first, id => (chosen.value = id));

const LOOKS: Record<Exclude<Verdict, 'none'>, { tone: string; label: string }> = {
  passed: { tone: 'ok', label: 'Last checks passed' },
  unsure: { tone: 'warn', label: 'Not all passed' },
  failed: { tone: 'danger', label: 'failed' },
};
function lineOf({ id }: Project): { tone?: string; label: string } {
  if (errors.value.has(id)) return { tone: 'warn', label: "Can't be loaded" };
  const tasks = boards.value.get(id);
  if (tasks === undefined) return { label: '…' };
  const verdict = verdictOf(tasks);
  if (verdict === 'none') return { label: 'Nothing checked yet' };
  const failing = failingOf(tasks).length;
  return verdict === 'failed'
    ? { ...LOOKS.failed, label: `${failing} ${failing === 1 ? 'task fails' : 'tasks fail'}` }
    : LOOKS[verdict];
}
const checked = (id: string) => checkedOf(boards.value.get(id) ?? []);
const statusOf = (status: string) => TASK_COLUMNS.find(c => c.status === status)?.label ?? status;
const nameOf = (owner: string) => personById(props.building, owner)?.person.name ?? owner;
</script>

<template>
  <p v-if="projects.length === 0" class="empty">There is no project to check yet.</p>
  <ProjectLines v-else v-model="chosen" :projects="projects">
    <template #line="{ project }">
      <StateBadge :look="projectLook(project.status)" />
      <span class="verdict" :class="lineOf(project).tone ? ['badge', `tone-${lineOf(project).tone}`] : 'muted'">{{ lineOf(project).label }}</span>
    </template>
    <template #default="{ project }">
      <ErrorNote v-if="errors.has(project.id)" :error="errors.get(project.id)" />
      <p v-else-if="boards.has(project.id) && checked(project.id).length === 0" class="muted text">
        No task of this project was checked. Checks are commands in its <code>.ai-office/checks.yaml</code>, which run when a
        worker hands in a task.
      </p>
      <ul v-else class="tasks">
        <li v-for="task in checked(project.id)" :key="task.id">
          <b>{{ task.title }}</b>
          <span class="muted small">
            {{ statusOf(task.status) }}<template v-if="task.owner"> · {{ nameOf(task.owner) }}</template> · <RelTime :at="task.checkRun.at" />
          </span>
          <TaskChecks :run="task.checkRun" />
        </li>
      </ul>
      <div class="row">
        <button type="button" class="button small" @click="emit('go', projectFloorId(project.id))">To its floor</button>
        <RouterLink :to="`/projects/${project.id}`" class="button small">Project page<ArrowRight aria-hidden="true" /></RouterLink>
      </div>
    </template>
  </ProjectLines>
</template>

<style scoped>
.verdict { margin-left: auto; white-space: nowrap; }
.text { margin: 0; }
.tasks { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.tasks > li { display: grid; gap: 4px; min-width: 0; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius); overflow-wrap: anywhere; }
.small { font-size: 12px; }
</style>
