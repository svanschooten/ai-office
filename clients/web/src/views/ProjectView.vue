<script setup lang="ts">
import { ArrowLeft, Files, LayoutDashboard, MessageSquare, SquareKanban, Users } from '@lucide/vue';
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import { computed } from 'vue';
import { useProject, useTeam } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import WorkerCard from '@/components/WorkerCard.vue';
import ProjectFiles from '@/components/project/ProjectFiles.vue';
import ProjectHeader from '@/components/project/ProjectHeader.vue';
import ProjectMessages from '@/components/project/ProjectMessages.vue';
import ProjectOverview from '@/components/project/ProjectOverview.vue';
import TaskBoard from '@/components/project/TaskBoard.vue';
import { hasLeft } from '@/lib/team';

const props = defineProps<{ id: string }>();

const query = useProject(() => props.id);
const project = computed(() => query.data.value?.project);
const team = useTeam(() => props.id);
const here = computed(() => team.value.filter(w => !hasLeft(w)));
const past = computed(() => team.value.filter(hasLeft));
</script>

<template>
  <div class="page">
    <RouterLink to="/projects" class="back muted"><ArrowLeft aria-hidden="true" />Projects</RouterLink>
    <ErrorNote :error="query.error.value" />

    <template v-if="project">
      <ProjectHeader :project="project" />

      <TabsRoot default-value="overview" class="tabs">
        <TabsList class="tabs-list" aria-label="Project">
          <TabsTrigger value="overview" class="tab"><LayoutDashboard aria-hidden="true" />Overview</TabsTrigger>
          <TabsTrigger value="board" class="tab"><SquareKanban aria-hidden="true" />Board</TabsTrigger>
          <TabsTrigger value="files" class="tab"><Files aria-hidden="true" />Files</TabsTrigger>
          <TabsTrigger value="messages" class="tab"><MessageSquare aria-hidden="true" />Messages</TabsTrigger>
          <TabsTrigger value="team" class="tab">
            <Users aria-hidden="true" />Team <span class="mono muted">{{ team.length }}</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" class="tab-panel">
          <ProjectOverview :project="project" :etag="query.data.value?.etag" :team="team" />
        </TabsContent>

        <TabsContent value="board" class="tab-panel">
          <TaskBoard :project-id="id" />
        </TabsContent>

        <TabsContent value="files" class="tab-panel">
          <ProjectFiles :project-id="id" />
        </TabsContent>

        <TabsContent value="messages" class="tab-panel">
          <ProjectMessages :project-id="id" :job="project.kind === 'job' ? project : undefined" />
        </TabsContent>

        <TabsContent value="team" class="tab-panel stack-3">
          <p v-if="team.length === 0" class="empty">No one works on this project yet.</p>
          <div v-if="here.length > 0" class="grid-cards">
            <WorkerCard v-for="worker in here" :key="worker.id" :worker="worker" :project-name="project.name" />
          </div>
          <section v-if="past.length > 0" class="stack">
            <h2>{{ here.length > 0 ? 'Worked on it before' : 'Worked on this project' }}</h2>
            <div class="grid-cards">
              <WorkerCard v-for="worker in past" :key="worker.id" :worker="worker" :project-name="project.name" />
            </div>
          </section>
        </TabsContent>
      </TabsRoot>
    </template>
  </div>
</template>

<style scoped>
.back { display: inline-flex; align-items: center; gap: 4px; text-decoration: none; font-size: 12px; }
.back svg { width: 14px; height: 14px; }
</style>
