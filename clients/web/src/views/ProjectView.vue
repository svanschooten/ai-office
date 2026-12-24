<script setup lang="ts">
import {
  Archive,
  ArrowLeft,
  FolderOpen,
  SquareKanban,
  LayoutDashboard,
  MessageSquare,
  Pause,
  Play,
  Users,
} from '@lucide/vue';
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import { computed } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { usePendingStaff, useProject, useSnapshot, useUsage } from '@/api/queries';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import RelTime from '@/components/RelTime.vue';
import StaffRequestCard from '@/components/StaffRequestCard.vue';
import StateBadge from '@/components/StateBadge.vue';
import WorkerCard from '@/components/WorkerCard.vue';
import CancelProject from '@/components/project/CancelProject.vue';
import PlanPanel from '@/components/project/PlanPanel.vue';
import ProjectMessages from '@/components/project/ProjectMessages.vue';
import TaskBoard from '@/components/project/TaskBoard.vue';
import TeamProposalPanel from '@/components/project/TeamProposalPanel.vue';
import { useAction } from '@/lib/action';
import { cost, tokens } from '@/lib/format';
import { ENDED, PLANNED, projectLook } from '@/lib/states';

const props = defineProps<{ id: string }>();

const query = useProject(() => props.id);
const project = computed(() => query.data.value?.project);
const staff = usePendingStaff(() => props.id);
const snapshot = useSnapshot();
const usage = useUsage(() => props.id);

const team = computed(
  () => snapshot.data.value?.workers.filter(w => w.projectId === props.id) ?? []
);

const showPlan = computed(
  () => project.value !== undefined && PLANNED.includes(project.value.status)
);

const PAUSE_REASONS: Record<string, string> = {
  budget: 'its budget ran out',
  project_manager: 'its project manager was lost',
  recovered_after_crash: 'the daemon restarted while it ran',
  office_folder: "its folder reached the office's own",
};

const { busy, error, run } = useAction();
const stale = [keys.project(props.id), keys.projects, keys.snapshot];
const pause = () => run(() => api.postProjectsByIdPause(props.id), stale);
const resume = () => run(() => api.postProjectsByIdResume(props.id), stale);
const archive = () => api.postProjectsByIdArchive(props.id);

const canPause = computed(
  () =>
    project.value !== undefined &&
    !['paused', 'archived', 'completed', 'cancelled', 'failed', 'draft'].includes(
      project.value.status
    )
);
</script>

<template>
  <div class="page">
    <RouterLink to="/projects" class="back muted"><ArrowLeft aria-hidden="true" />Projects</RouterLink>
    <ErrorNote :error="query.error.value" />

    <template v-if="project">
      <div class="page-head">
        <div class="grow">
          <h1>{{ project.name ?? 'Unnamed project' }}</h1>
          <p class="sub row">
            <span class="mono">{{ project.id }}</span>
            <FolderOpen aria-hidden="true" class="inline-icon" />
            <span class="mono">{{ project.rootDirectory }}</span>
          </p>
        </div>
        <StateBadge :look="projectLook(project.status)" :state="project.status" solid />
        <template v-if="may('interact')">
          <button v-if="project.status === 'paused'" class="button" type="button" :disabled="busy" @click="resume">
            <Play aria-hidden="true" />Resume
          </button>
          <button v-else-if="canPause" class="button" type="button" :disabled="busy" @click="pause">
            <Pause aria-hidden="true" />Pause
          </button>
          <ActionDialog
            v-if="ENDED.includes(project.status)"
            label="Archive"
            :title="`Archive ${project.name ?? project.id}?`"
            description="Its team is let go and it leaves the list. Its files stay where they are."
            variant="danger"
            :action="archive"
          >
            <template #icon><Archive aria-hidden="true" /></template>
          </ActionDialog>
        </template>
        <CancelProject :project="project" />
      </div>
      <ErrorNote :error="error" />
      <div v-if="project.status === 'paused' && project.pauseReason" class="note tone-paused">
        <Pause aria-hidden="true" />
        <span>Paused because {{ PAUSE_REASONS[project.pauseReason] ?? project.pauseReason }}.</span>
      </div>

      <TabsRoot default-value="overview" class="tabs">
        <TabsList class="tabs-list" aria-label="Project">
          <TabsTrigger value="overview" class="tab"><LayoutDashboard aria-hidden="true" />Overview</TabsTrigger>
          <TabsTrigger value="board" class="tab"><SquareKanban aria-hidden="true" />Board</TabsTrigger>
          <TabsTrigger value="messages" class="tab"><MessageSquare aria-hidden="true" />Messages</TabsTrigger>
          <TabsTrigger value="team" class="tab">
            <Users aria-hidden="true" />Team <span class="mono muted">{{ team.length }}</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" class="tab-panel">
          <div class="two-col">
            <div class="stack-3">
              <TeamProposalPanel v-if="project.status === 'proposed'" :project-id="id" />
              <StaffRequestCard v-for="request in staff.data.value ?? []" :key="request.id" :request="request" />
              <PlanPanel
                v-if="showPlan"
                :project-id="id"
                :awaiting="project.status === 'awaiting_plan_approval'"
                :etag="query.data.value?.etag"
              />
              <section class="panel stack">
                <h2>Brief</h2>
                <MarkdownText :source="project.description" />
                <MarkdownText v-if="project.details" :source="project.details" />
              </section>
              <section v-if="project.questions?.length" class="panel stack">
                <h2>Questions</h2>
                <dl class="qa">
                  <template v-for="question in project.questions" :key="question">
                    <dt>{{ question }}</dt>
                    <dd :class="{ muted: !project.answers?.[question] }">
                      {{ project.answers?.[question] ?? 'Not answered yet' }}
                    </dd>
                  </template>
                </dl>
              </section>
            </div>
            <aside class="stack-3">
              <section class="panel stack">
                <h2>Facts</h2>
                <dl class="facts">
                  <dt>Created</dt><dd><RelTime :at="project.createdAt" /></dd>
                  <dt>Updated</dt><dd><RelTime :at="project.updatedAt" /></dd>
                  <dt>Workers</dt><dd class="mono">{{ team.length }}</dd>
                </dl>
              </section>
              <section class="panel stack">
                <h2>Spend</h2>
                <dl v-if="usage.data.value" class="facts">
                  <dt>Tokens in</dt><dd class="mono">{{ tokens(usage.data.value.totals.inputTokens) }}</dd>
                  <dt>Tokens out</dt><dd class="mono">{{ tokens(usage.data.value.totals.outputTokens) }}</dd>
                  <dt>Cost</dt><dd class="mono">{{ cost(usage.data.value.totals.cost) }}</dd>
                  <template v-if="project.budget?.tokens">
                    <dt>Token budget</dt><dd class="mono">{{ tokens(project.budget.tokens) }}</dd>
                  </template>
                  <template v-if="project.budget?.cost">
                    <dt>Cost budget</dt><dd class="mono">{{ cost(project.budget.cost) }}</dd>
                  </template>
                </dl>
                <ErrorNote :error="usage.error.value" />
              </section>
            </aside>
          </div>
        </TabsContent>

        <TabsContent value="board" class="tab-panel">
          <TaskBoard :project-id="id" />
        </TabsContent>

        <TabsContent value="messages" class="tab-panel">
          <ProjectMessages :project-id="id" />
        </TabsContent>

        <TabsContent value="team" class="tab-panel">
          <p v-if="team.length === 0" class="empty">No one works on this project yet.</p>
          <div class="grid-cards">
            <WorkerCard v-for="worker in team" :key="worker.id" :worker="worker" :project-name="project.name" />
          </div>
        </TabsContent>
      </TabsRoot>
    </template>
  </div>
</template>

<style scoped>
.back { display: inline-flex; align-items: center; gap: 4px; text-decoration: none; font-size: 12px; }
.back svg { width: 14px; height: 14px; }
.inline-icon { width: 14px; height: 14px; }
.sub.row { gap: 6px; font-size: 12px; }
.facts { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; margin: 0; }
.facts dt { color: var(--text-muted); }
.facts dd { margin: 0; text-align: right; }
.qa { margin: 0; display: grid; gap: 4px; }
.qa dt { font-weight: 600; }
.qa dd { margin: 0 0 8px; }
</style>
