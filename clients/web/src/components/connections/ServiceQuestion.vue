<script setup lang="ts">
/**
 * What a service asks the user during a call, and the answer. The service
 * wrote the text and the labels: they are only ever shown as plain text. The
 * office never answers by itself, so nothing is chosen that wasn't suggested.
 */
import type { ServiceQuestion } from '@svanschooten/ai-office-contract';
import { Check, X } from '@lucide/vue';
import { computed, reactive, ref, useId } from 'vue';
import { may } from '@/api/client';
import { visible, visibleLine } from '@/lib/connections';
import { keyOf, typedOf, valuesOf, type Value } from '@/lib/service-question';

/** Give it a key per question, as the form belongs to one. */
const props = defineProps<{ question: ServiceQuestion; /** Who asks. */ from: string; busy: boolean }>();
const emit = defineEmits<{ answer: [answer: { yes: boolean; values?: Record<string, Value> }] }>();

const { fields } = props.question;
const typed = reactive(typedOf(fields));
const checked = computed(() => valuesOf(fields, typed));
const tried = ref(false);
const id = useId();

const until = computed(() => new Date(props.question.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));

function yes() {
  tried.value = true;
  if (props.busy || !('values' in checked.value)) return;
  emit('answer', { yes: true, ...(fields.length === 0 ? {} : { values: checked.value.values }) });
}
</script>

<template>
  <form class="stack-3 question" novalidate @submit.prevent="yes">
    <div class="stack">
      <span :id="`${id}-text`" class="label">{{ from }} asks</span>
      <p class="words" dir="ltr">{{ visible(question.text) }}</p>
    </div>
    <template v-if="may('approve')">
      <template v-for="(field, i) in fields" :key="i">
        <fieldset v-if="field.kind === 'choices'" :disabled="busy">
          <legend class="label">{{ visibleLine(field.label) }}{{ field.required ? '' : ' (optional)' }}</legend>
          <label v-for="option in field.options" :key="option.value" class="pick">
            <input v-model="typed[keyOf(i)]" type="checkbox" :value="option.value" /><span>{{ visibleLine(option.label) }}</span>
          </label>
          <span v-if="field.hint" class="hint">{{ visibleLine(field.hint) }}</span>
        </fieldset>
        <label v-else class="field">
          <span class="label">{{ visibleLine(field.label) }}{{ field.required ? '' : ' (optional)' }}</span>
          <select v-if="field.kind === 'choice' || field.kind === 'yes-no'" v-model="typed[keyOf(i)]" class="select" :disabled="busy">
            <option value="">{{ field.required ? 'Choose' : 'No answer' }}</option>
            <template v-if="field.kind === 'yes-no'"><option value="yes">Yes</option><option value="no">No</option></template>
            <option v-for="option in field.options" v-else :key="option.value" :value="option.value">{{ visibleLine(option.label) }}</option>
          </select>
          <input
            v-else
            v-model="typed[keyOf(i)]"
            class="input"
            type="text"
            :inputmode="field.kind === 'number' ? 'decimal' : undefined"
            autocomplete="off"
            :disabled="busy"
          />
          <span v-if="field.hint" class="hint">{{ visibleLine(field.hint) }}</span>
        </label>
      </template>
      <p v-if="fields.some(f => f.kind === 'text')" class="small"><b>Never fill in a password, key or code here.</b> What you type goes to {{ from }}.</p>
      <p v-if="tried && 'problem' in checked" class="problem" role="alert">{{ checked.problem }}</p>
      <div class="row">
        <button type="submit" class="button ok" :aria-describedby="`${id}-text`" :disabled="busy"><Check aria-hidden="true" />{{ busy ? 'Sending…' : 'Yes' }}</button>
        <button type="button" class="button danger" :aria-describedby="`${id}-text`" :disabled="busy" @click="emit('answer', { yes: false })"><X aria-hidden="true" />No</button>
      </div>
    </template>
    <p v-else class="muted">Answering takes a token with the <code>approve</code> scope.</p>
    <p class="muted small">You can answer until <time :datetime="question.until">{{ until }}</time>. After that, the office says no.</p>
  </form>
</template>

<style scoped>
.question { grid-template-columns: minmax(0, 1fr); }
p { margin: 0; overflow-wrap: anywhere; }
.words {
  padding: 8px 10px; border-left: 3px solid var(--highlight-fg); background: var(--sunken); unicode-bidi: isolate; white-space: pre-wrap;
}
fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
legend { padding: 0; margin-bottom: 4px; }
.label, .hint { overflow-wrap: anywhere; unicode-bidi: isolate; }
.hint { font-size: 11px; color: var(--text-muted); }
.pick { display: flex; align-items: flex-start; gap: var(--space-2); padding: 6px 0; font-size: 13px; cursor: pointer; }
.pick span { min-width: 0; overflow-wrap: anywhere; }
.small { font-size: 12px; }
.problem { font-size: 13px; color: var(--danger-fg); }
</style>
