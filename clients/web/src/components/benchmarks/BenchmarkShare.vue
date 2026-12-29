<script setup lang="ts">
/** Sharing a result of this office: choose it, read all of it, and send it with your own GitHub account. */
import type { Benchmark, BenchmarkShare } from '@svanschooten/ai-office-contract';
import { computed, ref, watch } from 'vue';
import { api } from '@/api/client';
import ErrorNote from '@/components/ErrorNote.vue';
import { aboutOf, modelsOf } from '@/lib/benchmarks';

const props = defineProps<{ results: readonly Benchmark[] }>();
const mine = computed(() => props.results.filter(({ source }) => source === 'own'));

const id = ref('');
const share = ref<BenchmarkShare>();
const error = ref<unknown>(null);
const read = ref(false);
const copied = ref(false);

watch(id, async chosen => {
  share.value = undefined;
  error.value = null;
  read.value = false;
  copied.value = false;
  if (chosen === '') return;
  try {
    const found = await api.getBenchmarksByIdShare(chosen);
    // Another was chosen in the meantime
    if (id.value === chosen) share.value = found;
  } catch (thrown) {
    if (id.value === chosen) error.value = thrown;
  }
});
/** Shared by now, or gone. */
watch(mine, own => {
  if (!own.some(result => result.id === id.value)) id.value = '';
});

const texts = computed(() => [...new Set(share.value?.texts ?? [])]);

async function copy() {
  try {
    await navigator.clipboard.writeText(share.value!.content);
    copied.value = true;
  } catch {
    // Only allowed on a secure address: the file can still be saved
    save();
  }
}

function save() {
  const url = URL.createObjectURL(new Blob([share.value!.content], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: share.value!.fileName });
  link.click();
  URL.revokeObjectURL(url);
}
</script>

<template>
  <section v-if="mine.length" class="panel stack-3 share">
    <div>
      <h2>Share your results</h2>
      <p class="muted">
        Others see on the website, and in their own offices, how this model did for you. Nothing is sent until you do it
        yourself, in the last step.
      </p>
    </div>
    <ErrorNote :error="error" />
    <label class="field">
      <span>1. Choose a result</span>
      <select v-model="id" class="select">
        <option value="">Choose…</option>
        <option v-for="result in mine" :key="result.id" :value="result.id">
          {{ modelsOf(result) }}, {{ result.tests.length }} test{{ result.tests.length === 1 ? '' : 's' }}, {{ aboutOf(result) }}, {{ result.startedAt.slice(0, 10) }}
        </option>
      </select>
    </label>

    <template v-if="share">
      <p v-if="share.missingBase" class="note tone-warn">
        This is a swap, and its base run {{ share.missingBase }} is not shared yet. Share that one first: without it, nobody
        can tell what the swap changed.
      </p>
      <div class="stack">
        <h3>2. Read what gets public</h3>
        <p>
          The model and its prices, what you typed in, the version of AI.Office, and the measurements with their dates. There
          are no keys, addresses, folders or computer names in it.
        </p>
        <p v-if="share.positions.length" class="note tone-warn">
          Positions you made yourself are shared by name: {{ share.positions.join(', ') }}. What they say is not.
        </p>
        <template v-if="texts.length">
          <p>What the model wrote, which can repeat something of your own templates:</p>
          <pre v-for="text in texts" :key="text">{{ text }}</pre>
        </template>
        <details>
          <summary>The whole file, {{ share.fileName }}</summary>
          <pre class="file" tabindex="0">{{ share.content }}</pre>
        </details>
        <label class="row">
          <input v-model="read" type="checkbox" />
          I have read it, and all of it may be public
        </label>
      </div>
      <div v-if="read" class="stack">
        <h3>3. Send it from GitHub</h3>
        <ol class="stack">
          <li>
            Copy the file, or save it.
            <span class="row">
              <button type="button" class="button small" @click="copy">{{ copied ? 'Copied' : 'Copy the file' }}</button>
              <button type="button" class="button small" @click="save">Save the file</button>
            </span>
          </li>
          <li>
            <a :href="share.newFileUrl" target="_blank" rel="noopener noreferrer">Open a new file on GitHub</a>, sign in, and
            paste it there. The name is filled in.
          </li>
          <li>Choose “Commit changes” or “Propose changes”, and GitHub makes the pull request with you. It is checked, and then looked at by a person.</li>
        </ol>
        <p class="muted">
          <template v-if="share.formUrl">
            Rather not make a pull request?
            <a :href="share.formUrl" target="_blank" rel="noopener noreferrer">Paste it in the form</a>.
          </template>
          In a terminal,
          with GitHub's command <code>gh</code>, one command does it all:
        </p>
        <pre class="mono">ai-office benchmark share {{ share.id }} --pull-request</pre>
      </div>
    </template>
  </section>
</template>

<style scoped>
section, .stack { grid-template-columns: minmax(0, 1fr); min-width: 0; }
.field .select { width: 100%; max-width: 640px; }
ol { margin: 0; padding-left: 20px; }
li .row { margin-top: 6px; }
pre { margin: 0; padding: var(--space-2) var(--space-3); background: var(--sunken); border: 1px solid var(--border); border-radius: var(--radius); overflow-x: auto; }
.file { max-height: 320px; margin-top: 6px; overflow: auto; }
</style>
