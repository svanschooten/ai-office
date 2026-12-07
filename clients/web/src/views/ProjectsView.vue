<script setup lang="ts">
import { FolderOpen, Plus } from '@lucide/vue';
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
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useProjects } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import StateBadge from '@/components/StateBadge.vue';
import { useAction } from '@/lib/action';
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
const form = reactive({ name: '', description: '', rootDirectory: '' });
const { busy, error, run } = useAction();

function reset(value: boolean) {
  open.value = value;
  if (value) {
    Object.assign(form, { name: '', description: '', rootDirectory: '' });
    error.value = null;
  }
}

async function create() {
  let id: string | undefined;
  const ok = await run(async () => {
    const created = await api.postProjects({
      description: form.description.trim(),
      rootDirectory: form.rootDirectory.trim(),
      ...(form.name.trim() === '' ? {} : { name: form.name.trim() }),
    });
    id = created.projectId;
  }, [keys.projects]);
  if (ok && id !== undefined) {
    open.value = false;
    await router.push(`/projects/${id}`);
  }
}
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="grow">
        <h1>Projects</h1>
        <p class="sub">Each project gets a team, a plan and a board.</p>
      </div>
      <label v-if="hidden || showClosed" class="row muted">
        <input v-model="showClosed" type="checkbox" /> Show archived
        <span v-if="hidden" class="mono">({{ hidden }})</span>
      </label>
      <DialogRoot v-if="may('interact')" :open="open" @update:open="reset">
        <DialogTrigger class="button primary"><Plus aria-hidden="true" />New project</DialogTrigger>
        <DialogPortal>
          <DialogOverlay class="overlay" />
          <DialogContent class="dialog">
            <DialogTitle as="h2">New project</DialogTitle>
            <DialogDescription class="muted">
              Tell the CEO what you want done. It analyzes the project, may ask
              you questions, and proposes a team for you to approve.
            </DialogDescription>
            <form class="stack-3" @submit.prevent="create">
              <label class="field">
                <span class="label">Name (optional)</span>
                <input v-model="form.name" class="input" maxlength="200" />
              </label>
              <label class="field">
                <span class="label">What should be done</span>
                <textarea
                  v-model="form.description"
                  class="textarea"
                  rows="5"
                  required
                  placeholder="Build a static site that…"
                />
              </label>
              <label class="field">
                <span class="label">Folder</span>
                <input
                  v-model="form.rootDirectory"
                  class="input mono"
                  required
                  placeholder="/home/you/projects/site"
                  spellcheck="false"
                />
                <span class="hint">
                  The project's folder on the daemon's machine, as an absolute
                  path. It must be inside a workspace root the daemon allows.
                </span>
              </label>
              <ErrorNote :error="error" />
              <div class="actions">
                <DialogClose class="button ghost" type="button">Cancel</DialogClose>
                <button
                  class="button primary"
                  type="submit"
                  :disabled="busy || !form.description.trim() || !form.rootDirectory.trim()"
                >
                  Create project
                </button>
              </div>
            </form>
          </DialogContent>
        </DialogPortal>
      </DialogRoot>
    </div>

    <ErrorNote :error="projects.error.value" />
    <p v-if="projects.data.value && shown.length === 0" class="empty">
      No projects yet. Start one with <b>New project</b>.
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
