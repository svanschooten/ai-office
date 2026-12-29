<script setup lang="ts">
/** What to test. Hands over what the office is asked for; it says itself what can't be. */
import type { Benchmark, PostBenchmarkRunsBody } from '@svanschooten/ai-office-contract';
import { computed, reactive, watch } from 'vue';
import BackendSelect from '@/components/BackendSelect.vue';
import ModelSelect from '@/components/ModelSelect.vue';
import { aboutOf, modelsOf, QUICK, TESTS, type TestId } from '@/lib/benchmarks';

const props = defineProps<{ results: readonly Benchmark[]; busy: boolean }>();
const emit = defineEmits<{ ask: [request: PostBenchmarkRunsBody]; change: [] }>();

const form = reactive({
  what: 'own' as 'own' | 'base' | 'swap',
  backend: '',
  model: '',
  against: '',
  position: '',
  tests: 'quick' as 'quick' | 'full' | TestId,
  rounds: 1,
  hardware: '',
  maxCost: '' as number | '',
});
// What was asked about is no longer what would run
watch(form, () => emit('change'));

/** Those that say what each position did; the office knows whether they say the team too. */
const bases = computed(() =>
  props.results.filter(({ swap, tests }) => swap === undefined && tests.some(t => t.era === 'current' && t.positions.length > 0))
);
const positions = computed(() => {
  const base = bases.value.find(({ id }) => id === form.against);
  return [...new Set(base?.tests.flatMap(t => t.positions.map(own => own.position)) ?? [])].sort();
});
watch(positions, known => {
  if (!known.includes(form.position)) form.position = '';
});

const ready = computed(
  () =>
    form.what === 'own' ||
    (form.backend !== '' && form.model !== '' && (form.what === 'base' || (form.against !== '' && form.position !== '')))
);

function ask() {
  const { what, backend, model, against, position, tests, rounds, hardware, maxCost } = form;
  emit('ask', {
    ...(what === 'base' ? { base: { backend, model } } : {}),
    ...(what === 'swap' ? { swap: { backend, model, against, position } } : {}),
    // Without it, all: for a swap those that can be compared
    ...(tests === 'full' ? {} : { tests: tests === 'quick' ? [...QUICK] : [tests] }),
    rounds,
    ...(hardware.trim() === '' ? {} : { hardware: hardware.trim() }),
    ...(maxCost === '' ? {} : { maxCost }),
  });
}
</script>

<template>
  <form class="stack-3" @submit.prevent="ask">
    <fieldset class="stack">
      <legend>What to test</legend>
      <label class="row"><input v-model="form.what" type="radio" value="own" /> My office, with its own templates and models</label>
      <label class="row"><input v-model="form.what" type="radio" value="base" /> One model for every position, to compare models by</label>
      <label class="row"><input v-model="form.what" type="radio" value="swap" /> Another model for one position than in an earlier run</label>
    </fieldset>
    <div class="fields">
      <template v-if="form.what === 'swap'">
        <label class="field">
          <span>Earlier run</span>
          <select v-model="form.against" class="select" required>
            <option value="" disabled>Choose…</option>
            <option v-for="base in bases" :key="base.id" :value="base.id">
              {{ modelsOf(base) }}, {{ aboutOf(base) }}, {{ base.startedAt.slice(0, 10) }}
            </option>
          </select>
        </label>
        <label class="field">
          <span>Position</span>
          <select v-model="form.position" class="select" required :disabled="positions.length === 0">
            <option value="" disabled>Choose…</option>
            <option v-for="own in positions" :key="own" :value="own">{{ own }}</option>
          </select>
        </label>
      </template>
      <template v-if="form.what !== 'own'">
        <div class="field">
          <span>Backend</span>
          <BackendSelect v-model="form.backend" label="Backend" />
        </div>
        <div class="field">
          <span>Model</span>
          <ModelSelect v-model="form.model" :backend="form.backend || undefined" label="Model" />
        </div>
      </template>
      <label class="field">
        <span>Tests</span>
        <select v-model="form.tests" class="select">
          <option value="quick">A quick look: {{ QUICK.length }} short tests</option>
          <option value="full">All {{ form.what === 'swap' ? 'that can be compared' : TESTS.length }}, to share</option>
          <option v-for="{ id, name } in TESTS" :key="id" :value="id">Only {{ name }}</option>
        </select>
      </label>
      <label class="field">
        <span>Rounds</span>
        <input v-model.number="form.rounds" class="input" type="number" min="1" max="20" step="1" required />
        <span class="hint">3 to share: one round says little</span>
      </label>
      <label class="field">
        <span>Hardware</span>
        <input v-model="form.hardware" class="input" maxlength="200" placeholder="RTX 3060, 12 GB" />
        <span class="hint">What a model of your own runs on. It gets public if you share the result</span>
      </label>
      <label class="field">
        <span>Stop at a cost of</span>
        <input v-model.number="form.maxCost" class="input" type="number" min="0.01" step="any" placeholder="5" />
        <span class="hint">US dollars, for a paid provider</span>
      </label>
    </div>
    <div>
      <button type="submit" class="button" :disabled="busy || !ready">See what it takes</button>
    </div>
  </form>
</template>

<style scoped>
fieldset { margin: 0; padding: 0; border: 0; min-width: 0; }
legend { padding: 0; margin-bottom: 6px; }
fieldset .row { flex-wrap: nowrap; }
fieldset input { flex: none; }
.fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)); gap: var(--space-3); align-items: start; }
.field { min-width: 0; }
.field .select, .field .input { width: 100%; }
</style>
