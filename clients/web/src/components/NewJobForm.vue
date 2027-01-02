<script setup lang="ts">
/** Has one worker do something, without a team or a plan. What is typed stays until it is sent (lib/drafts.ts). */
import { computed } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useAction } from '@/lib/action';
import { filesOf, holding, sentAway, trayOf } from '@/lib/attachments';
import { forgetNewJob, newJob as form } from '@/lib/drafts';
import { useOfficeFiles } from '@/lib/office-files';
import { startOutside } from '@/lib/outside';
import { limitsOf } from '@/lib/result';
import ErrorNote from './ErrorNote.vue';
import AttachFiles from './files/AttachFiles.vue';
import FolderField from './FolderField.vue';
import OfficeFilesNote from './OfficeFilesNote.vue';
import WithoutMemory from './memory/WithoutMemory.vue';
import OutsideFields from './outside/OutsideFields.vue';
import TextRuleField from './outside/TextRuleField.vue';
import LimitFields from './project/LimitFields.vue';
import WorkerFields from './WorkerFields.vue';

const emit = defineEmits<{ created: [id: string] }>();
const { busy, error, run } = useAction();
const { held, accept } = useOfficeFiles(error, () => form.rootDirectory);
const tray = trayOf('job');

const limits = computed(() => limitsOf(form.limits));
/** The office takes a backend only with one of its models. */
const needsModel = computed(() => form.backend !== '' && !form.model.trim());

async function start() {
  if (busy.value || holding(tray) || limits.value.problem !== undefined || needsModel.value) return;
  const attached = filesOf(tray);
  const accepted = accept();
  const chosen = Object.fromEntries(
    Object.entries({ name: form.name, position: form.position, backend: form.backend, model: form.model })
      .map(([key, value]) => [key, value.trim()])
      .filter(([, value]) => value !== '')
  );
  let id: string | undefined;
  const ok = await run(async () => {
    const job = await api.postJobs({
      description: form.description.trim(),
      rootDirectory: form.rootDirectory.trim(),
      ...chosen,
      ...(limits.value.limits === undefined ? {} : { budget: limits.value.limits }),
      ...(form.withoutMemory ? { withoutMemory: true } : {}),
      ...startOutside(form),
      ...accepted,
      ...attached,
    });
    id = job.id;
  }, [keys.projects, keys.snapshot]);
  if (id === undefined) return;
  sentAway(tray, attached);
  forgetNewJob();
  if (ok) emit('created', id);
}
</script>

<template>
  <form class="stack-3" novalidate @submit.prevent="start">
    <label class="field">
      <span class="label">What should be done</span>
      <textarea v-model="form.description" class="textarea" rows="4" required placeholder="Summarize the PDF files in this folder in summary.md" />
    </label>
    <AttachFiles
      :tray="tray"
      :sent="{ for: 'job', position: form.position.trim(), backend: form.backend.trim(), model: form.model.trim() }"
      :disabled="busy"
    />
    <FolderField v-model="form.rootDirectory" label="Folder" />
    <details>
      <summary>More choices</summary>
      <div class="stack-3 more">
        <label class="field">
          <span class="label">Name (optional)</span>
          <input v-model="form.name" class="input" maxlength="200" />
        </label>
        <WorkerFields v-model="form" />
        <LimitFields v-model="form.limits" label="What it may use (optional)" />
        <p class="muted hint">Without one, the office's limit for small jobs applies.</p>
        <WithoutMemory v-model="form.withoutMemory" />
        <TextRuleField v-model="form.textRule" />
        <OutsideFields v-model="form" single />
      </div>
    </details>
    <p v-if="limits.problem" class="problem" role="alert">{{ limits.problem }}</p>
    <OfficeFilesNote v-if="held.length > 0" :files="held" />
    <ErrorNote v-else :error="error" />
    <div class="actions">
      <slot />
      <button
        class="button primary"
        type="submit"
        :disabled="busy || holding(tray) || !form.description.trim() || !form.rootDirectory.trim() || limits.problem !== undefined || needsModel"
      >
        {{ held.length > 0 ? 'Use these files and start' : 'Start' }}
      </button>
    </div>
  </form>
</template>

<style scoped>
summary { cursor: pointer; font-size: 13px; }
.more { padding-top: var(--space-3); }
.hint, .problem { margin: 0; font-size: 13px; }
.problem { color: var(--danger-fg); }
</style>
