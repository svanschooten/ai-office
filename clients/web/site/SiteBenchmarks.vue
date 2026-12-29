<script setup lang="ts">
/** The benchmarks on the website: the shared results, as every office gets them. */
import type { Benchmark } from '@svanschooten/ai-office-contract';
import { SunMoon } from '@lucide/vue';
import { reactive, ref, watch } from 'vue';
import BenchmarkCompare from '@/components/benchmarks/BenchmarkCompare.vue';
import { queryOf, viewOf, type View } from '@/lib/benchmarks';
import { remember } from '@/lib/storage';

const REPOSITORY = 'https://github.com/svanschooten/ai-office';

const results = ref<Benchmark[]>();
const failed = ref(false);
async function load() {
  try {
    const response = await fetch('page.json');
    if (!response.ok) throw new Error(String(response.status));
    results.value = (await response.json()) as Benchmark[];
  } catch {
    failed.value = true;
  }
}
void load();

function asked(): View {
  const query: Record<string, string[]> = {};
  for (const [key, value] of new URLSearchParams(location.search)) (query[key] ??= []).push(value);
  return viewOf(query);
}
const view = ref(asked());
watch(view, chosen => {
  const query = new URLSearchParams(
    Object.entries(queryOf(chosen)).flatMap(([key, value]) => [value].flat().map(one => [key, one]))
  ).toString();
  history.replaceState(null, '', query === '' ? location.pathname : `?${query}`);
});

// theme.js of the website has set them, and its other pages read what is remembered
const theme = reactive({ ...document.documentElement.dataset } as { style: string; mode: string });
function set(key: 'style' | 'mode', value: string) {
  theme[key] = value;
  document.documentElement.dataset[key] = value;
  remember(key, value);
}
</script>

<template>
  <header class="site">
    <a class="logo" href="../">
      <svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M16 1 32 9 16 17 0 9ZM0 13l16 8 16-8v4l-16 8-16-8zm0 8 16 8 16-8v4l-16 8L0 25Z" /></svg>ai.office
    </a>
    <nav aria-label="Main">
      <a href="../#tour">Tour</a>
      <a href="../#start">Get started</a>
      <a :href="REPOSITORY">GitHub</a>
    </nav>
    <div class="row">
      <div class="segmented" role="group" aria-label="Style">
        <button type="button" :aria-pressed="theme.style === 'cyber'" @click="set('style', 'cyber')">Cyber</button>
        <button type="button" :aria-pressed="theme.style === 'retro'" @click="set('style', 'retro')">Retro</button>
      </div>
      <button
        type="button"
        class="button small"
        aria-label="Dark mode"
        :aria-pressed="theme.mode === 'dark'"
        @click="set('mode', theme.mode === 'dark' ? 'light' : 'dark')"
      >
        <SunMoon aria-hidden="true" />
      </button>
    </div>
  </header>

  <main class="page">
    <div class="intro">
      <h1>How AI models compare</h1>
      <p>
        An AI team in ai.office does the same twelve small projects on one model after another. Checks decide what is
        right: they run the code, compare the figures and open the website it made. No model judges another.
      </p>
      <p class="muted">
        Whoever shares a result ran the tests themselves, and nobody can check that. Each one shows where it ran, with
        which version, and how many rounds it did.
      </p>
    </div>

    <p v-if="failed" class="empty">The results can't be loaded now. They are on <a :href="`${REPOSITORY}/blob/master/docs/benchmarks.md`">GitHub</a> too.</p>
    <BenchmarkCompare v-else-if="results" v-model:view="view" :results="results" />

    <section class="panel stack">
      <h2>Test your own model</h2>
      <p>
        With ai.office installed, this does four short tests with your office. The result stays on your computer until
        you share it. <a :href="`${REPOSITORY}/blob/master/docs/testing.md#benchmark`">How it works</a>
      </p>
      <pre class="mono">ai-office benchmark run --tests quick</pre>
      <p class="muted">
        <a href="benchmarks-2.json">All results as one file</a>, which your office fetches too.
      </p>
    </section>
  </main>
</template>

<style scoped>
.site { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); padding: var(--space-2) var(--space-5); background: var(--surface); border-bottom: 1px solid var(--border); }
.logo { display: flex; align-items: center; gap: 8px; margin-right: auto; font: 700 18px/24px var(--font-display); color: var(--text); text-decoration: none; }
.logo svg { width: 22px; height: 22px; color: var(--accent-fg); }
nav { display: flex; flex-wrap: wrap; gap: var(--space-3); }
nav a { color: var(--text); text-decoration: none; }
nav a:hover { text-decoration: underline; }
.page { margin: 0 auto; max-width: 1200px; }
.page > * { min-width: 0; }
.page { grid-template-columns: minmax(0, 1fr); }
.intro { display: grid; gap: var(--space-2); max-width: 75ch; padding-top: var(--space-3); }
pre { margin: 0; padding: var(--space-2) var(--space-3); background: var(--sunken); border: 1px solid var(--border); border-radius: var(--radius); overflow-x: auto; }
@media (max-width: 900px) { .site { padding: var(--space-2) var(--space-3); } }
</style>
