<script setup lang="ts">
/** The whiteboard and the meeting table: the tasks, the plan and the brief. */
import { FileText, ScrollText, SquareKanban } from '@lucide/vue';
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import { computed } from 'vue';
import { useProject } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import SentFiles from '@/components/files/SentFiles.vue';
import JobHelp from '@/components/project/JobHelp.vue';
import PlanPanel from '@/components/project/PlanPanel.vue';
import ProjectCheckpoints from '@/components/project/ProjectCheckpoints.vue';
import ProjectQuestions from '@/components/project/ProjectQuestions.vue';
import TaskBoard from '@/components/project/TaskBoard.vue';
import TeamProposalPanel from '@/components/project/TeamProposalPanel.vue';
import { PLANNED } from '@/lib/states';

const props = defineProps<{ projectId: string; first: 'tasks' | 'plan'; /** A small job has no plan, only what to do. */ job?: boolean }>();

const query = useProject(() => props.projectId);
const project = computed(() => query.data.value?.project);
</script>

<template>
  <!-- A project that becomes a small job loses its plan: start at the brief -->
  <TabsRoot :key="String(job)" :default-value="job && first === 'plan' ? 'brief' : first">
    <TabsList class="tabs-list" aria-label="On the whiteboard">
      <TabsTrigger value="tasks" class="tab"><SquareKanban aria-hidden="true" />Tasks</TabsTrigger>
      <TabsTrigger v-if="!job" value="plan" class="tab"><ScrollText aria-hidden="true" />Plan</TabsTrigger>
      <TabsTrigger value="brief" class="tab"><FileText aria-hidden="true" />{{ job ? 'What to do' : 'Brief' }}</TabsTrigger>
    </TabsList>
    <TabsContent value="tasks" class="tab-panel"><TaskBoard :project-id="projectId" /></TabsContent>
    <TabsContent v-if="!job" value="plan" class="tab-panel stack-3">
      <ErrorNote :error="query.error.value" />
      <template v-if="project">
        <ProjectCheckpoints v-if="project.status !== 'awaiting_plan_approval'" :project="project" />
        <TeamProposalPanel v-if="project.status === 'proposed'" :project-id="projectId" />
        <PlanPanel
          v-else-if="PLANNED.includes(project.status)"
          :project-id="projectId"
          :awaiting="project.status === 'awaiting_plan_approval'"
          :etag="query.data.value?.etag"
        >
          <ProjectCheckpoints v-if="project.status === 'awaiting_plan_approval'" inside :project="project" />
        </PlanPanel>
        <p v-else class="empty">There is no plan yet. The project manager makes one once the team is hired.</p>
        <ProjectQuestions :project="project" />
      </template>
    </TabsContent>
    <TabsContent value="brief" class="tab-panel stack">
      <ErrorNote :error="query.error.value" />
      <template v-if="project">
        <JobHelp v-if="job" :project="project" stopped />
        <MarkdownText :source="project.description" />
        <MarkdownText v-if="project.details" :source="project.details" />
        <SentFiles :key="project.id" :project-id="project.id" />
      </template>
    </TabsContent>
  </TabsRoot>
</template>
