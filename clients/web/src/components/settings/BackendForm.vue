<script setup lang="ts">
/**
 * Add a backend, or change one. A key typed here is kept in secrets.yaml,
 * readable by the office's user alone, and never shown again.
 */
import type { Backend } from '@ai-office/contract';
import { computed, reactive, watch } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { BACKEND_TYPES, modelList, needsKeyAgain, type ProviderType } from '@/lib/backends';
import SettingsDialog from './SettingsDialog.vue';

const props = defineProps<{ backend?: Backend | undefined }>();
const open = defineModel<boolean>('open', { required: true });

const LIMITS = [
  ['max_concurrent', 'Calls at once'],
  ['rpm', 'Requests per minute'],
  ['tpm', 'Tokens per minute'],
  ['max_tokens_per_call', 'Tokens per answer'],
] as const;
type LimitKey = (typeof LIMITS)[number][0];

/** Which models can see images: `default` leaves it to the office. */
type Vision = 'default' | 'all' | 'some' | 'none';

function visionOf(models: readonly string[] | undefined): Vision {
  if (models === undefined) return 'default';
  if (models.includes('*')) return 'all';
  return models.length === 0 ? 'none' : 'some';
}

const form = reactive({
  vision: 'default' as Vision,
  visionModels: '',
  id: '',
  type: 'openai-compatible' as ProviderType,
  url: '',
  key: '',
  clearKey: false,
  keyEnv: '',
  timeout: '',
  priority: '',
  limits: {} as Record<LimitKey, string>,
});

watch(
  () => [open.value, props.backend] as const,
  ([isOpen, backend]) => {
    if (!isOpen) return;
    form.id = backend?.id ?? '';
    form.type = (backend?.type ?? 'openai-compatible') as ProviderType;
    form.url = backend?.url ?? '';
    form.key = '';
    form.clearKey = false;
    form.keyEnv = backend?.api_key_env ?? '';
    form.timeout = backend?.timeout?.toString() ?? '';
    form.priority = backend?.priority?.toString() ?? '';
    form.vision = visionOf(backend?.vision_models);
    form.visionModels =
      form.vision === 'some' ? (backend?.vision_models ?? []).join(', ') : '';
    for (const [key] of LIMITS) {
      form.limits[key] = backend?.limits?.[key]?.toString() ?? '';
    }
  },
  { immediate: true }
);

const editing = computed(() => props.backend !== undefined);
const { busy, error, run } = useAction();
/** The stored key doesn't go along to another server. */
const keyAgain = computed(() => needsKeyAgain(props.backend, form.url));

/** A number field's value: Vue gives numbers, an emptied field ''. */
const number = (value: string | number | undefined) =>
  value === undefined || String(value).trim() === '' ? undefined : Number(value);

/** The limits as typed; undefined when none is set. */
function limits() {
  const set = Object.fromEntries(
    LIMITS.flatMap(([key]) => {
      const n = number(form.limits[key] ?? '');
      return n === undefined ? [] : [[key, n]];
    })
  );
  return Object.keys(set).length === 0 ? undefined : set;
}

/** The models that can see images, as chosen; undefined for the default. */
function visionModels(): string[] | undefined {
  switch (form.vision) {
    case 'all':
      return ['*'];
    case 'none':
      return [];
    case 'some':
      return modelList(form.visionModels);
    default:
      return undefined;
  }
}

async function save() {
  const done = await run(async () => {
    if (props.backend === undefined) {
      await api.postBackends({
        id: form.id.trim(),
        type: form.type,
        url: form.url.trim() || undefined,
        api_key: form.key.trim() || undefined,
        api_key_env: form.keyEnv.trim() || undefined,
        timeout: number(form.timeout),
        priority: number(form.priority),
        limits: limits(),
        vision_models: visionModels(),
      });
      return;
    }
    const before = props.backend;
    const text = (value: string, was: string | undefined) => {
      const now = value.trim();
      return now === (was ?? '') ? undefined : now === '' ? null : now;
    };
    const numeric = (value: string, was: number | undefined) => {
      const now = number(value);
      return now === was ? undefined : (now ?? null);
    };
    const nextLimits = limits();
    const nextVision = visionModels();
    await api.patchBackendsById(before.id, {
      url: text(form.url, before.url),
      api_key: form.clearKey ? null : form.key.trim() || undefined,
      api_key_env: text(form.keyEnv, before.api_key_env),
      timeout: numeric(form.timeout, before.timeout),
      priority: numeric(form.priority, before.priority),
      limits:
        JSON.stringify(nextLimits ?? null) === JSON.stringify(before.limits ?? null)
          ? undefined
          : (nextLimits ?? null),
      vision_models:
        JSON.stringify(nextVision) === JSON.stringify(before.vision_models)
          ? undefined
          : (nextVision ?? null),
    });
  }, [keys.backends, keys.providers, keys.status]);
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
