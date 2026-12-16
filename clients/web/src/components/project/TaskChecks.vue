<script setup lang="ts">
/** What a task's checks found when it was last handed in. */
import type { Task } from '@ai-office/contract';
import { CircleCheck, CircleDashed, CircleX } from '@lucide/vue';
import { computed } from 'vue';

type Run = NonNullable<Task['checkRun']>;
type Result = Run['results'][number];

const props = defineProps<{ run: Run }>();

const LOOK = {
  passed: { label: 'passed', tone: 'ok', icon: CircleCheck },
  failed: { label: 'failed', tone: 'danger', icon: CircleX },
  not_run: { label: 'not run', tone: 'muted', icon: CircleDashed },
} as const;

const summary = computed(() => {
  const count = (outcome: Result['outcome']) =>
    props.run.results.filter(r => r.outcome === outcome).length;
  return (['failed', 'not_run', 'passed'] as const)
    .filter(outcome => count(outcome) > 0)
    .map(outcome => `${count(outcome)} ${LOOK[outcome].label}`)
    .join(', ');
});
/** The worst of them: one that failed, else one that did not run. */
const worst = computed(() => {
  const has = (outcome: Result['outcome']) => props.run.results.some(r => r.outcome === outcome);
  return LOOK[has('failed') ? 'failed' : has('not_run') ? 'not_run' : 'passed'];
});

const detail = (result: Result) =>
  [
    LOOK[result.outcome].label,
    result.timedOut ? 'stopped at its timeout' : undefined,
    result.outcome === 'failed' && result.exitCode !== undefined ? `exit code ${result.exitCode}` : undefined,
    result.reason,
    result.required ? undefined : 'not required',
  ]
    .filter(Boolean)
    .join(', ');
</script>

<template>
  <details class="checks">
    <summary :class="`tone-${worst.tone}`">
      <component :is="worst.icon" aria-hidden="true" />Checks: {{ summary }}
    </summary>
    <ul>
      <li v-for="result in run.results" :key="result.id" :class="`tone-${LOOK[result.outcome].tone}`">
        <span class="line">
          <component :is="LOOK[result.outcome].icon" aria-hidden="true" />
          <span><b>{{ result.id }}</b> {{ detail(result) }}</span>
        </span>
        <code v-if="result.command">{{ result.command }}</code>
        <pre v-if="result.output" tabindex="0">{{ result.output }}</pre>
      </li>
    </ul>
    <p v-if="run.bounces > 0" class="muted">Sent back by its checks {{ run.bounces === 1 ? 'once' : `${run.bounces} times` }}.</p>
  </details>
</template>

<style scoped>
.checks { font-size: 11px; min-width: 0; }
summary, .line { display: flex; align-items: center; gap: 4px; }
summary { cursor: pointer; color: var(--c-fg); font-weight: 600; }
svg { width: 13px; height: 13px; flex: none; color: var(--c-fg); }
ul { list-style: none; margin: 6px 0 0; padding: 0; display: grid; gap: 6px; }
li { display: grid; gap: 4px; min-width: 0; }
code { overflow-wrap: anywhere; font-size: 10px; line-height: 14px; }
pre {
  margin: 0; padding: 6px; max-height: 180px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere;
  font-size: 10px; line-height: 14px; background: var(--sunken); border: 1px solid var(--border); border-radius: var(--radius);
}
</style>
