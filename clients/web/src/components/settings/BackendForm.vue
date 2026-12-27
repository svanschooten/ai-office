<script setup lang="ts">
/**
 * Add a backend, or change one. A key typed here is kept in secrets.yaml,
 * readable by the office's user alone, and never shown again.
 */
import type { Backend } from '@svanschooten/ai-office-contract';
import { computed, reactive, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { changesTo, fieldsOf, LIMITS, newBackend } from '@/lib/backend-form';
import { BACKEND_TYPES, needsKeyAgain } from '@/lib/backends';
import SettingsDialog from './SettingsDialog.vue';

const props = defineProps<{ backend?: Backend | undefined }>();
const open = defineModel<boolean>('open', { required: true });

const form = reactive(fieldsOf(props.backend));
watch(
  () => [open.value, props.backend] as const,
  ([isOpen, backend]) => {
    if (isOpen) Object.assign(form, fieldsOf(backend));
  }
);

const editing = computed(() => props.backend !== undefined);
const { busy, error, run } = useAction();
/** The stored key doesn't go along to another server. */
const keyAgain = computed(() => needsKeyAgain(props.backend, form.url));

async function save() {
  const { backend } = props;
  const done = await run(
    () => (backend === undefined ? api.postBackends(newBackend(form)) : api.patchBackendsById(backend.id, changesTo(backend, form))),
    [keys.backends, keys.providers, keys.status]
  );
  if (done) open.value = false;
}
</script>

<template>
  <SettingsDialog
    v-model:open="open"
    :title="editing ? `Change ${backend?.id}` : 'Add a backend'"
    description="For Anthropic, OpenAI, LM Studio, Ollama or an OpenAI-compatible server, Connect a provider does this in fewer steps."
  >
    <form class="stack-3" @submit.prevent="save">
      <div v-if="!editing" class="two">
        <label class="field">
          <span class="label">Id</span>
          <input
            v-model="form.id"
            class="input mono"
            required
            pattern="[a-z0-9][a-z0-9._\-]*"
            placeholder="lmstudio"
          />
          <span class="hint">How positions and the CEO name it.</span>
        </label>
        <label class="field">
          <span class="label">Type</span>
          <select v-model="form.type" class="select">
            <option v-for="t in BACKEND_TYPES" :key="t.value" :value="t.value">
              {{ t.label }}
            </option>
          </select>
        </label>
      </div>
      <label class="field">
        <span class="label">URL</span>
        <input
          v-model="form.url"
          class="input mono"
          type="url"
          :placeholder="
            form.type === 'ollama'
              ? 'http://localhost:11434'
              : form.type === 'openai-compatible'
                ? 'http://localhost:1234/v1'
                : 'The provider\'s own'
          "
        />
      </label>
      <div class="two">
        <label class="field">
          <span class="label">API key</span>
          <input
            v-model="form.key"
            class="input mono"
            type="password"
            autocomplete="off"
            :disabled="form.clearKey"
            :required="keyAgain && !form.clearKey"
            :placeholder="
              editing && !keyAgain && backend?.api_key_source === 'secret'
                ? 'Keep the stored key'
                : ''
            "
          />
          <span v-if="keyAgain" class="hint" role="status">
            Another server: give the key again, or remove it. The stored one is only for
            {{ backend?.url }}.
          </span>
          <span v-else class="hint">Kept in secrets.yaml, readable by you alone; never shown.</span>
        </label>
        <label class="field">
          <span class="label">Or from the variable</span>
          <input
            v-model="form.keyEnv"
            class="input mono"
            pattern="[A-Za-z_][A-Za-z0-9_]*"
            placeholder="OPENAI_API_KEY"
          />
          <span class="hint">Set where the daemon runs, and listed in config/api-key-variables.txt there; it wins over a stored key.</span>
        </label>
      </div>
      <label v-if="editing && (backend?.has_api_key || keyAgain)" class="row">
        <input v-model="form.clearKey" type="checkbox" /> Remove the stored key
      </label>
      <fieldset class="limits">
        <legend class="label">Limits (empty: none)</legend>
        <label v-for="[key, label] in LIMITS" :key="key" class="field">
          <span class="hint">{{ label }}</span>
          <input v-model="form.limits[key]" class="input" type="number" min="1" step="1" />
        </label>
      </fieldset>
      <div class="two">
        <label class="field">
          <span class="label">Models that can see images</span>
          <select v-model="form.vision" class="select" name="vision">
            <option value="default">Default</option>
            <option value="all">All of them</option>
            <option value="some">Only these</option>
            <option value="none">None</option>
          </select>
          <span class="hint">
            By default all on Anthropic's and OpenAI's own servers, and none
            elsewhere. A worker on another model is told it can't look at an image.
          </span>
        </label>
        <label v-if="form.vision === 'some'" class="field">
          <span class="label">Model ids</span>
          <input
            v-model="form.visionModels"
            class="input mono"
            name="vision-models"
            required
            placeholder="qwen3-vl-8b, gemma-3-12b"
          />
          <span class="hint">As the backend lists them, with commas in between.</span>
        </label>
      </div>
      <div class="two">
        <label class="field">
          <span class="label">Timeout (ms)</span>
          <input v-model="form.timeout" class="input" type="number" min="1" step="1" placeholder="30000" />
        </label>
        <label class="field">
          <span class="label">Priority</span>
          <input v-model="form.priority" class="input" type="number" min="1" step="1" />
        </label>
      </div>
      <ErrorNote :error="error" />
      <div class="actions">
        <button class="button ghost" type="button" @click="open = false">Cancel</button>
        <button class="button primary" type="submit" :disabled="busy">
          {{ editing ? 'Save' : 'Add' }}
        </button>
      </div>
    </form>
  </SettingsDialog>
</template>

<style scoped>
.two { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); align-items: start; }
.limits { border: 1px solid var(--border); border-radius: var(--radius); padding: var(--space-2) var(--space-3); display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--space-2); margin: 0; }
.limits legend { padding: 0 4px; }
@media (max-width: 600px) {
  .two, .limits { grid-template-columns: 1fr; }
}
</style>
