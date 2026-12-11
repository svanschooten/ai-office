<script setup lang="ts">
/**
 * Remove a backend. While something still uses it the daemon says what:
 * the CEO and workers can be moved from here, the rest is named.
 */
import { ApiRequestError, type ApiErrorDetail, type Backend } from '@ai-office/contract';
import { computed, ref, watch } from 'vue';
import { api, describeError } from '@/api/client';
import { keys } from '@/api/keys';
import { useModels } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import SettingsDialog from './SettingsDialog.vue';

const props = defineProps<{ backend: Backend; others: Backend[] }>();
const open = defineModel<boolean>('open', { required: true });

const uses = ref<readonly ApiErrorDetail[]>([]);
const target = ref<string | undefined>(undefined);
const model = ref('');
const { busy, error, run } = useAction();

watch(open, isOpen => {
  if (!isOpen) return;
  uses.value = [];
  error.value = null;
  target.value = props.others[0]?.id;
  model.value = '';
});

const models = useModels(target, () => uses.value.length > 0);

/** The users that can be moved from here. */
const movable = computed(() =>
  uses.value.filter(u => u.path === 'ceo' || u.path.startsWith('workers.'))
);
const fixed = computed(() => uses.value.filter(u => !movable.value.includes(u)));

/** What to show: templates in one line, the rest one by one. */
const shown = computed(() => {
  const templates = uses.value.filter(u => u.path.startsWith('positions.'));
  const rest = uses.value.filter(u => !templates.includes(u));
  return [
    ...rest.map(u => ({ key: u.path, path: u.path, message: u.message })),
    ...(templates.length === 0
      ? []
      : [
          {
            key: 'positions',
            path: 'positions',
            message: `${templates.length} position template${templates.length === 1 ? '' : 's'} default to it: ${templates.map(t => t.path.slice('positions.'.length)).join(', ')}`,
          },
        ]),
  ];
});

async function remove() {
  error.value = null;
  try {
    await api.deleteBackendsById(props.backend.id);
    await run(async () => {}, [keys.backends, keys.providers]);
    open.value = false;
  } catch (e) {
    if (e instanceof ApiRequestError && e.status === 409 && e.details.length > 0) {
      uses.value = e.details;
    } else {
      error.value = e;
    }
  }
}

async function moveThem() {
  const to = target.value;
  const name = model.value.trim();
  if (to === undefined || name === '') return;
  const moved = await run(async () => {
    for (const use of movable.value) {
      if (use.path === 'ceo') {
        await api.patchCeo({ backend: to, model: name });
      } else {
        await api.patchWorkersById(use.path.slice('workers.'.length), {
          backend: to,
          model: name,
        });
      }
    }
  }, [keys.ceo, keys.snapshot, keys.status]);
  if (moved) await remove();
}
</script>

<template>
  <SettingsDialog
    v-model:open="open"
    :title="`Remove ${backend.id}`"
    :description="
      uses.length
        ? 'It is still in use. Move what can be moved, then it is removed.'
        : 'Its settings and its stored key are removed. Nothing that uses it may be left.'
    "
  >
    <div v-if="uses.length" class="stack-3">
      <ul class="uses">
        <li v-for="use in shown" :key="use.key">
          <code>{{ use.path }}</code> {{ use.message }}
        </li>
      </ul>
      <p v-if="fixed.length" class="note tone-warn">
        <span>
          Templates and settings that name it must be changed first, under
          Templates (their <code>default_backend</code>) and Office.
        </span>
      </p>
      <form v-if="movable.length" class="stack" @submit.prevent="moveThem">
        <span class="label">Move the CEO and workers above to</span>
        <div class="row">
          <select v-model="target" class="select grow" required>
            <option v-for="b in others" :key="b.id" :value="b.id">{{ b.id }}</option>
          </select>
          <input
            v-model="model"
            class="input mono grow"
            list="remove-models"
            placeholder="Model"
            required
          />
          <datalist id="remove-models">
            <option v-for="m in models.data.value ?? []" :key="m.id" :value="m.id" />
          </datalist>
        </div>
        <p v-if="models.error.value" class="hint muted">
          Its models could not be listed: {{ describeError(models.error.value) }}
        </p>
        <p v-if="!others.length" class="note tone-warn">Add another backend first.</p>
        <div class="actions">
          <button
            class="button danger"
            type="submit"
            :disabled="busy || !others.length || fixed.length > 0"
          >
            Move {{ movable.length }} and remove
          </button>
        </div>
      </form>
    </div>
    <ErrorNote :error="error" />
    <div class="actions">
      <button class="button ghost" type="button" @click="open = false">Cancel</button>
      <button v-if="!uses.length" class="button danger" type="button" :disabled="busy" @click="remove">
        Remove
      </button>
    </div>
  </SettingsDialog>
</template>

<style scoped>
.uses { margin: 0; padding-left: 18px; display: grid; gap: 4px; overflow-wrap: anywhere; }
.hint { font-size: 11px; }
</style>
