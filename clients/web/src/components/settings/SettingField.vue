<script setup lang="ts">
/**
 * One setting of config.yaml, edited as its schema says; a group of them
 * nests. Edits go into `holder[name]`, the draft the page sends as a patch.
 */
import { computed, inject, nextTick, onUnmounted, ref, watch } from 'vue';
import BackendSelect from '@/components/BackendSelect.vue';
import ModelSelect from '@/components/ModelSelect.vue';
import {
  fieldKind,
  humanize,
  TEXT_ERRORS,
  under,
  type JsonSchema,
} from '@/lib/settings-form';

defineOptions({ name: 'SettingField' });

const props = defineProps<{
  name: string;
  path: string;
  schema: JsonSchema;
  definitions: Record<string, JsonSchema>;
  holder: Record<string, unknown>;
  fileOnly: readonly string[];
  restartOnly: readonly string[];
  /** Invalid paths, from the daemon's answer. */
  problems: Readonly<Record<string, string>>;
  /** Already read-only from above. */
  locked?: boolean;
}>();

/** The select's entry for a value of your own. */
const OWN = '';

const kind = computed(() => fieldKind(props.schema, props.definitions));
const readOnly = computed(
  () => props.locked === true || under(props.path, props.fileOnly) !== undefined
);
const restart = computed(() => props.restartOnly.includes(props.path));
const value = computed({
  get: () => props.holder[props.name],
  set: v => {
    // An emptied optional field is removed, so its default applies again
    if (v === '' || v === undefined) {
      // eslint-disable-next-line vue/no-mutating-props
      delete props.holder[props.name];
    } else {
      // eslint-disable-next-line vue/no-mutating-props
      props.holder[props.name] = v;
    }
  },
});
const id = computed(() => `setting-${props.path.replace(/\./g, '-')}`);
const problem = computed(() =>
  Object.entries(props.problems).find(
    ([p]) => p === props.path || p.startsWith(`${props.path}.`)
  )
);

// Groups edit their own object, made when first needed
const group = computed(() => {
  const current = props.holder[props.name];
  if (typeof current === 'object' && current !== null && !Array.isArray(current)) {
    return current as Record<string, unknown>;
  }
  const made: Record<string, unknown> = {};
  return made;
});
watch(
  group,
  made => {
    if (kind.value.kind === 'group' && props.holder[props.name] !== made) {
      // eslint-disable-next-line vue/no-mutating-props
      props.holder[props.name] = made;
    }
  },
  { immediate: true }
);

// Lists and JSON are text while edited
const text = ref('');
const textError = ref<string | undefined>(undefined);

// The page won't save while a field's text doesn't parse
const textErrors = inject(TEXT_ERRORS, undefined);
watch(textError, error => {
  if (error === undefined) textErrors?.delete(props.path);
  else textErrors?.add(props.path);
});
onUnmounted(() => textErrors?.delete(props.path));

/** What the text says, as a value; undefined when it doesn't parse. */
function parsed(input: string): { value: unknown } | undefined {
  if (kind.value.kind === 'list') {
    const lines = input
      .split('\n')
      .map(line => line.trim())
      .filter(line => line !== '');
    return { value: lines };
  }
  if (input.trim() === '') return { value: undefined };
  try {
    return { value: JSON.parse(input) as unknown };
  } catch {
    return undefined;
  }
}

// Also when the draft is replaced, as by "Discard", which may leave the
// value as it was while the text doesn't parse
watch(
  () => [props.holder, JSON.stringify(props.holder[props.name])] as const,
  ([, current]) => {
    const v = props.holder[props.name];
    if (kind.value.kind !== 'list' && kind.value.kind !== 'json') return;
    // Typed here: the text already says this, so it stays as typed
    const typed = parsed(text.value);
    if (typed !== undefined && JSON.stringify(typed.value) === current) return;
    textError.value = undefined;
    if (kind.value.kind === 'list') {
      text.value = Array.isArray(v) ? v.join('\n') : '';
    } else {
      text.value = v === undefined ? '' : JSON.stringify(v, null, 2);
    }
  },
  { immediate: true }
);
function fromText(input: string) {
  text.value = input;
  const result = parsed(input);
  if (result === undefined) {
    textError.value = 'Not valid JSON yet';
    return;
  }
  textError.value = undefined;
  value.value = result.value;
}

// A text with known values: pick one, or type your own
const suggested = computed(() => (props.schema.examples ?? []).map(String));
const own = ref(false);
watch(
  () => props.holder,
  () => (own.value = false)
);
const choice = computed({
  get: () => {
    const current = String(value.value ?? '');
    return own.value || !suggested.value.includes(current) ? OWN : current;
  },
  set: (v: string) => {
    own.value = v === OWN;
    value.value = v;
    if (v === OWN) void nextTick(() => ownInput.value?.focus());
  },
});
const ownInput = ref<HTMLInputElement>();

// A text that names a backend, or a model of the backend beside it
const pick = computed(() =>
  kind.value.kind === 'text' ? props.schema['x-pick'] : undefined
);
const named = computed({
  get: () => (typeof value.value === 'string' ? value.value : undefined),
  set: v => (value.value = v),
});
const backendBeside = computed(() => {
  const beside = props.holder[props.schema['x-backend'] ?? ''];
  return typeof beside === 'string' ? beside : undefined;
});

const number = computed({
  get: () => (typeof value.value === 'number' ? value.value : ''),
  set: (v: number | string) => (value.value = v === '' ? undefined : Number(v)),
});
const defaultText = computed(() => {
  const d = props.schema.default;
  return d === undefined ? '' : typeof d === 'object' ? JSON.stringify(d) : String(d);
});
</script>

<template>
  <fieldset v-if="kind.kind === 'group'" class="group" :disabled="readOnly">
    <legend>
      {{ humanize(name) }}
      <span v-if="readOnly && !locked" class="badge tone-muted" title="Only config.yaml can change it">file only</span>
      <span v-if="restart" class="badge tone-warn" title="Applies after a restart">restart</span>
    </legend>
    <SettingField
      v-for="(child, key) in kind.fields"
      :key="key"
      :name="String(key)"
      :path="`${path}.${key}`"
      :schema="child"
      :definitions="definitions"
      :holder="group"
      :file-only="fileOnly"
      :restart-only="restartOnly"
      :problems="problems"
      :locked="readOnly"
    />
  </fieldset>
  <div v-else class="setting" :class="{ invalid: problem }">
    <label :for="id" class="name">
      {{ humanize(name) }}
      <span v-if="readOnly && !locked" class="badge tone-muted" title="Only config.yaml can change it">file only</span>
      <span v-if="restart" class="badge tone-warn" title="Applies after a restart">restart</span>
    </label>
    <div class="control">
      <input v-if="kind.kind === 'boolean'" :id="id" v-model="value" type="checkbox" :disabled="readOnly" />
      <input
        v-else-if="kind.kind === 'number'"
        :id="id"
        v-model="number"
        class="input"
        type="number"
        :step="kind.integer ? 1 : 'any'"
        :min="kind.min"
        :placeholder="defaultText"
        :disabled="readOnly"
      />
      <select v-else-if="kind.kind === 'choice'" :id="id" v-model="value" class="select" :disabled="readOnly">
        <option :value="undefined">{{ defaultText ? `Default (${defaultText})` : 'Not set' }}</option>
        <option v-for="o in kind.options" :key="o" :value="o">{{ o }}</option>
      </select>
      <template v-else-if="pick === 'backend' || pick === 'model'">
        <BackendSelect v-if="pick === 'backend'" :id="id" v-model="named" none="Not set" :disabled="readOnly" />
        <ModelSelect v-else :id="id" v-model="named" :backend="backendBeside" none="Not set" :disabled="readOnly" />
        <span class="hint muted">{{ schema.description }}</span>
      </template>
      <template v-else-if="kind.kind === 'text' && suggested.length">
        <select :id="id" v-model="choice" class="select" :aria-describedby="`${id}-hint`" :disabled="readOnly">
          <option v-for="o in suggested" :key="o" :value="o">{{ o }}</option>
          <option value="">Another…</option>
        </select>
        <input
          v-if="choice === ''"
          ref="ownInput"
          v-model="value"
          class="input mono"
          :aria-label="`${humanize(name)}, your own`"
          :aria-describedby="`${id}-hint`"
          placeholder="owner/name"
          :disabled="readOnly"
        />
        <span :id="`${id}-hint`" class="hint muted">{{ schema.description }}</span>
      </template>
      <input
        v-else-if="kind.kind === 'text'"
        :id="id"
        v-model="value"
        class="input mono"
        :placeholder="defaultText"
        :disabled="readOnly"
      />
      <textarea
        v-else
        :id="id"
        class="textarea mono"
        :value="text"
        :placeholder="kind.kind === 'list' ? 'One per line' : defaultText || 'JSON'"
        :disabled="readOnly"
        :rows="kind.kind === 'list' ? 3 : 4"
        @input="fromText(($event.target as HTMLTextAreaElement).value)"
      />
      <span v-if="textError" class="hint warn">{{ textError }}</span>
      <span v-if="problem" class="hint danger" role="alert">{{ problem[1] }}</span>
    </div>
  </div>
</template>

<style scoped>
.group { border: 1px solid var(--border); border-radius: var(--radius); padding: var(--space-2) var(--space-3) var(--space-3); margin: 0; display: grid; gap: var(--space-2); min-width: 0; }
.group legend { font-weight: 600; padding: 0 4px; display: inline-flex; gap: 6px; align-items: center; }
.setting { display: grid; grid-template-columns: minmax(160px, 240px) minmax(0, 1fr); gap: var(--space-3); align-items: start; }
.name { padding-top: 6px; display: inline-flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.control { display: grid; gap: 4px; }
.control input[type='checkbox'] { justify-self: start; margin-top: 9px; }
.hint { font-size: 11px; }
.hint.warn { color: var(--warn-fg); }
.hint.danger { color: var(--danger-fg); }
.invalid .input, .invalid .select, .invalid .textarea { border-color: var(--danger-fg); }
@media (max-width: 700px) {
  .setting { grid-template-columns: minmax(0, 1fr); gap: 4px; }
}
</style>
