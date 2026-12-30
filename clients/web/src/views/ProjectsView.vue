<script setup lang="ts">
import { FolderOpen, Plus, User } from '@lucide/vue';
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
} from 'reka-ui';
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { may } from '@/api/client';
import { useProjects } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import JobBadge from '@/components/JobBadge.vue';
import NewJobForm from '@/components/NewJobForm.vue';
import NewProjectForm from '@/components/NewProjectForm.vue';
import RelTime from '@/components/RelTime.vue';
import SettingsDialog from '@/components/settings/SettingsDialog.vue';
import StateBadge from '@/components/StateBadge.vue';
import { projectLook } from '@/lib/states';

const projects = useProjects();
const router = useRouter();
const showClosed = ref(false);

const CLOSED = ['archived', 'cancelled'];
const shown = computed(() =>
  [...(projects.data.value ?? [])]
    .filter(p => showClosed.value || !CLOSED.includes(p.status))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
);
const hidden = computed(
  () => (projects.data.value?.length ?? 0) - shown.value.length
);

const open = ref(false);
const openJob = ref(false);
async function created(id: string) {
  open.value = false;
  openJob.value = false;
  await router.push(`/projects/${id}`);
}
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="grow">
        <h1>Projects</h1>
        <p class="sub">Each project gets a team, a plan and a board. A small job gets one worker.</p>
      </div>
      <label v-if="hidden || showClosed" class="row muted">
        <input v-model="showClosed" type="checkbox" /> Show cancelled and archived
        <span v-if="hidden" class="mono">({{ hidden }})</span>
      </label>
      <button v-if="may('approve')" type="button" class="button" @click="openJob = true"><User aria-hidden="true" />Small job</button>
      <SettingsDialog
        v-model:open="openJob"
        title="A small job"
        description="One worker does it at once, without a team or a plan to approve. You get the result in your inbox."
      >
        <NewJobForm @created="created">
          <button type="button" class="button ghost" @click="openJob = false">Cancel</button>
        </NewJobForm>
      </SettingsDialog>
      <DialogRoot v-if="may('approve')" v-model:open="open">
        <DialogTrigger class="button primary"><Plus aria-hidden="true" />New project</DialogTrigger>
        <DialogPortal>
          <DialogOverlay class="overlay" />
          <DialogContent class="dialog">
            <DialogTitle as="h2">New project</DialogTitle>
            <DialogDescription class="muted">
              Tell the CEO what you want done. It analyzes the project, may ask
              you questions, and proposes a team for you to approve.
            </DialogDescription>
            <NewProjectForm @created="created">
              <DialogClose class="button ghost" type="button">Cancel</DialogClose>
            </NewProjectForm>
          </DialogContent>
        </DialogPortal>
      </DialogRoot>
    </div>

    <ErrorNote :error="projects.error.value" />
    <p v-if="projects.data.value && shown.length === 0" class="empty">
      No projects yet.<template v-if="may('approve')"> Start one with <b>New project</b><template v-if="projects.data.value.length === 0">,
        or go through the <RouterLink to="/start">first steps</RouterLink></template>.</template>
    </p>

    <div class="grid-cards">
      <RouterLink
        v-for="project in shown"
        :key="project.id"
        :to="`/projects/${project.id}`"
        class="panel stack project"
      >
        <header>
          <h2 class="grow name">{{ project.name ?? 'Unnamed' }}</h2>
          <JobBadge v-if="project.kind === 'job'" />
          <StateBadge :look="projectLook(project.status)" :state="project.status" />
        </header>
        <p class="description">{{ project.description }}</p>
        <div class="row muted meta">
          <FolderOpen aria-hidden="true" />
          <span class="mono path">{{ project.rootDirectory }}</span>
        </div>
        <div class="row muted meta">
          <span class="mono">{{ project.id }}</span>
          <span class="grow" />
          <span class="nowrap">Updated <RelTime :at="project.updatedAt" /></span>
        </div>
      </RouterLink>
    </div>
  </div>
</template>

<style scoped>
.name { font-size: 16px; overflow-wrap: anywhere; }
.project header { align-items: flex-start; }
.description { display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.meta { font-size: 11px; flex-wrap: nowrap; }
.meta svg { width: 14px; height: 14px; flex: none; }
.path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nowrap { white-space: nowrap; }
.meta .mono { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
