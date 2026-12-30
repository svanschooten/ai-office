<script setup lang="ts">
/** What two models made of the same test, side by side: the user says which is better, and only then sees which they are. */
import type { BenchmarkComparison, BenchmarkPair, BenchmarkWorkFile } from '@svanschooten/ai-office-contract';
import { computed, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useBenchmarkVerdicts } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import { useAction } from '@/lib/action';
import { TESTS, type TestId } from '@/lib/benchmarks';

type Side = 'a' | 'b';
const SIDES: readonly Side[] = ['a', 'b'];
const VERDICTS: readonly { id: BenchmarkComparison['verdict']; name: string }[] = [
  { id: 'a', name: 'A is better' },
  { id: 'b', name: 'B is better' },
  { id: 'equal', name: 'Equally good' },
  { id: 'neither', name: 'Neither is good enough' },
];

const verdicts = useBenchmarkVerdicts();
const { busy, error, run } = useAction();

const test = ref<TestId | ''>('');
const tests = computed(() => verdicts.data.value?.tests ?? []);
const nameOf = (id: TestId) => TESTS.find(own => own.id === id)?.name ?? id;
const left = computed(() => tests.value.filter(own => own.left > 0 && (test.value === '' || own.test === test.value)).length > 0);
const tally = computed(() =>
  test.value === '' ? (verdicts.data.value?.models ?? []) : (tests.value.find(own => own.test === test.value)?.models ?? [])
);

const pair = ref<BenchmarkPair>();
const told = ref<BenchmarkComparison>();
const none = ref(false);
/** On a narrow screen one side shows at a time. */
const facing = ref<Side>('a');
const file = ref('');
const shown = ref<Partial<Record<Side, BenchmarkWorkFile>>>({});

const files = computed(() => {
  const [a, b] = SIDES.map(side => pair.value?.[side].map(own => own.path) ?? []) as [string[], string[]];
  // What both made first
  return [...a.filter(own => b.includes(own)), ...a.filter(own => !b.includes(own)), ...b.filter(own => !a.includes(own))];
});
const has = (side: Side) => pair.value?.[side].some(own => own.path === file.value) === true;

async function look() {
  const { id } = pair.value!;
  const path = file.value;
  const found = await Promise.all(
    SIDES.map(async side => [side, has(side) ? await api.getBenchmarkComparisonsByIdFile(id, { side, path }) : undefined] as const)
  );
  // Another was chosen in the meantime
  if (pair.value?.id === id && file.value === path) shown.value = Object.fromEntries(found);
}
const open = (path: string) => {
  file.value = path;
  shown.value = {};
  return run(look);
};

const next = () =>
  run(async () => {
    const found = (await api.postBenchmarkComparisons(test.value === '' ? {} : { test: test.value })).pair;
    told.value = undefined;
    shown.value = {};
    facing.value = 'a';
    pair.value = found;
    none.value = found === undefined;
    file.value = files.value[0] ?? '';
    if (found !== undefined) await look();
  });
const judge = (verdict: BenchmarkComparison['verdict']) =>
  run(async () => {
    told.value = await api.postBenchmarkComparisonsByIdVerdict(pair.value!.id, { verdict });
  }, [keys.benchmarkVerdicts]);

watch(test, () => {
  pair.value = undefined;
  told.value = undefined;
  none.value = false;
});

const isMarkdown = ({ path }: BenchmarkWorkFile) => path !== 'haiku.md' && /\.md$/i.test(path);
</script>

<template>
  <section v-if="tests.length || verdicts.error.value" class="panel stack-3 judge">
    <div>
      <h2>Compare them yourself</h2>
      <p class="muted">
        The checks can't tell whether a text reads well or a page looks good. You see what two models made of the same
        test, and say which is better. Only then you see which models they are. What you say stays in your office.
      </p>
    </div>
    <ErrorNote :error="verdicts.error.value ?? error" />

    <div class="row">
      <label class="field">
        Test
        <select v-model="test" class="select" :disabled="busy">
          <option value="">Any test</option>
          <option v-for="own in tests" :key="own.test" :value="own.test">{{ nameOf(own.test) }}, {{ own.judged }} compared</option>
        </select>
      </label>
      <button v-if="!pair && left && may('interact')" type="button" class="button primary" :disabled="busy" @click="next">
        Show me two
      </button>
    </div>
    <p v-if="none || !left" class="muted">Nothing left to compare here. A new run of the tests adds more.</p>

    <template v-if="pair">
      <h3>{{ nameOf(pair.test) }}</h3>
      <p class="muted">{{ TESTS.find(own => own.id === pair!.test)?.what }}</p>
      <div v-if="files.length > 1" class="row files" role="group" aria-label="Files">
        <button v-for="path in files" :key="path" type="button" class="button small" :aria-pressed="path === file" @click="open(path)">
          {{ path }}
        </button>
      </div>
      <div class="segmented turn" role="group" aria-label="Show">
        <button v-for="side in SIDES" :key="side" type="button" :aria-pressed="facing === side" @click="facing = side">
          {{ side.toUpperCase() }}
        </button>
      </div>
      <div class="sides">
        <article v-for="side in SIDES" :key="side" :class="{ away: facing !== side }" :aria-label="side.toUpperCase()">
          <h4>
            {{ side.toUpperCase() }}<template v-if="told">: {{ told[side].model }}</template>
          </h4>
          <p v-if="!has(side)" class="muted">It didn't make this file.</p>
          <div v-else-if="shown[side]" class="work" tabindex="0">
            <img
              v-if="shown[side].kind === 'picture'"
              :src="`data:image/png;base64,${shown[side].content}`"
              :alt="`${file} of ${side.toUpperCase()}`"
            />
            <MarkdownText v-else-if="isMarkdown(shown[side])" :source="shown[side].content" />
            <pre v-else>{{ shown[side].content }}</pre>
            <p v-if="shown[side].cut" class="muted">Only the start of this file is shown.</p>
          </div>
        </article>
      </div>
      <div v-if="!told" class="row verdict" role="group" aria-label="Which is better?">
        <button v-for="own in VERDICTS" :key="own.id" type="button" class="button" :disabled="busy" @click="judge(own.id)">
          {{ own.name }}
        </button>
      </div>
      <div v-else class="row" role="status">
        <span>
          {{ VERDICTS.find(own => own.id === told!.verdict)?.name }}. A is <strong>{{ told.a.model }}</strong>, B is
          <strong>{{ told.b.model }}</strong>.
        </span>
        <button type="button" class="button primary" :disabled="busy" @click="next">Show me two more</button>
      </div>
    </template>

    <div v-if="tally.length" class="table-wrap">
      <table class="table">
        <caption class="muted">What you said{{ test === '' ? '' : ` of ${nameOf(test)}` }}</caption>
        <thead>
          <tr><th>Model</th><th class="num">Better</th><th class="num">Equal</th><th class="num">Worse</th><th class="num">Not good enough</th></tr>
        </thead>
        <tbody>
          <tr v-for="own in tally" :key="own.model">
            <td>{{ own.model }}</td>
            <td class="num">{{ own.better }}</td>
            <td class="num">{{ own.equal }}</td>
            <td class="num">{{ own.worse }}</td>
            <td class="num">{{ own.neither }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
section { grid-template-columns: minmax(0, 1fr); min-width: 0; container-type: inline-size; }
.row { align-items: end; flex-wrap: wrap; }
.sides { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
article { min-width: 0; }
h4 { margin: 0 0 6px; overflow-wrap: anywhere; }
.work { max-height: 70vh; overflow: auto; padding: var(--space-3); background: var(--sunken); border: 1px solid var(--border); border-radius: var(--radius); }
.work:has(> img) { padding: 0; }
.work img { display: block; width: 100%; }
.work pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.files .button { overflow-wrap: anywhere; }
.files [aria-pressed='true'] { border-color: var(--accent-fg); color: var(--accent-fg); }
.turn { display: none; justify-self: start; }
caption { text-align: left; padding-bottom: 6px; }
@container (max-width: 620px) {
  .turn { display: inline-flex; }
  .sides { grid-template-columns: minmax(0, 1fr); }
  .away { display: none; }
}
</style>
