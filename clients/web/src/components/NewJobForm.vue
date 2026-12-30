<script setup lang="ts">
/** Has one worker do something, without a team or a plan. What is typed stays until it is sent (lib/drafts.ts). */
import { computed } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { usePositions } from '@/api/queries';
import { useAction } from '@/lib/action';
import { forgetNewJob, newJob as form } from '@/lib/drafts';
import { useOfficeFiles } from '@/lib/office-files';
import { limitsOf } from '@/lib/result';
import BackendSelect from './BackendSelect.vue';
import ErrorNote from './ErrorNote.vue';
import FolderField from './FolderField.vue';
import ModelSelect from './ModelSelect.vue';
import OfficeFilesNote from './OfficeFilesNote.vue';
import LimitFields from './project/LimitFields.vue';

const emit = defineEmits<{ created: [id: string] }>();
const { busy, error, run } = useAction();
const { held, accept } = useOfficeFiles(error, () => form.rootDirectory);

/** Positions and backends are the admin's to see; anyone else gets the usual worker. */
const chooses = computed(() => may('admin'));
const known = usePositions(chooses);
/** Those that do the work themselves. */
const positions = computed(() =>
  [...(known.data.value?.values() ?? [])].filter(p => p.role === 'worker').sort((a, b) => a.name.localeCompare(b.name))
);
const limits = computed(() => limitsOf(form.limits));
/** The office takes a backend only with one of its models. */
const needsModel = computed(() => form.backend !== '' && !form.model.trim());

async function start() {
  if (busy.value || limits.value.problem !== undefined || needsModel.value) return;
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
      ...accepted,
    });
    id = job.id;
  }, [keys.projects, keys.snapshot]);
  if (id === undefined) return;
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
    <FolderField v-model="form.rootDirectory" label="Folder" />
    <details>
      <summary>More choices</summary>
      <div class="stack-3 more">
        <label class="field">
          <span class="label">Name (optional)</span>
          <input v-model="form.name" class="input" maxlength="200" />
        </label>
        <template v-if="chooses">
          <label class="field">
            <span class="label">Who does it</span>
            <select v-model="form.position" class="select">
              <option value="">The assistant</option>
              <option v-for="p in positions.filter(p => p.id !== 'assistant')" :key="p.id" :value="p.id">{{ p.name }}</option>
            </select>
          </label>
          <ErrorNote :error="known.error.value" />
          <div class="field">
            <span class="label">Backend and model</span>
            <BackendSelect v-model="form.backend" label="Backend" none="As the position has it" @update:model-value="form.model = ''" />
            <ModelSelect v-if="form.backend" v-model="form.model" :backend="form.backend" label="Model" />
          </div>
        </template>
        <LimitFields v-model="form.limits" label="What it may use (optional)" />
        <p class="muted hint">Without one, the office's limit for small jobs applies.</p>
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
        :disabled="busy || !form.description.trim() || !form.rootDirectory.trim() || limits.problem !== undefined || needsModel"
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
