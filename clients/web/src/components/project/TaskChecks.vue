<script setup lang="ts">
/** What a task's checks found when it was last handed in. */
import type { Task } from '@svanschooten/ai-office-contract';
import { CircleAlert, CircleCheck, CircleDashed, CircleX } from '@lucide/vue';
import { computed } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';

type Run = NonNullable<Task['checkRun']>;
type Result = Run['results'][number];

const props = defineProps<{ run: Run; projectId: string }>();
const { busy, error, run: act } = useAction();

const accept = (check: string) =>
  act(() => api.postProjectsByIdChecksByCheckIdAcceptScript(props.projectId, check), [keys.tasks(props.projectId), keys.inbox]);

const LOOK = {
  passed: { label: 'passed', sum: 'passed', tone: 'ok', icon: CircleCheck },
  failed: { label: 'failed', sum: 'failed', tone: 'danger', icon: CircleX },
  optional: { label: 'failed', sum: 'optional failed', tone: 'warn', icon: CircleAlert },
  not_run: { label: 'not run', sum: 'not run', tone: 'muted', icon: CircleDashed },
} as const;

/** An optional check that failed stops nothing, and looks like it. */
const look = (result: Result) =>
  LOOK[result.outcome === 'failed' && !result.required ? 'optional' : result.outcome];

/** How many of each, the worst first. */
const found = computed(() =>
  (['failed', 'optional', 'not_run', 'passed'] as const)
    .map(kind => ({ ...LOOK[kind], count: props.run.results.filter(r => look(r) === LOOK[kind]).length }))
    .filter(({ count }) => count > 0)
);
const summary = computed(() => found.value.map(({ count, sum }) => `${count} ${sum}`).join(', '));
const worst = computed(() => found.value[0] ?? LOOK.passed);

const detail = (result: Result) =>
  [
    look(result).label,
    result.timedOut ? 'stopped at its timeout' : undefined,
    result.outcome === 'failed' && result.exitCode !== undefined ? `exit code ${result.exitCode}` : undefined,
    result.reason,
    result.required ? undefined : 'optional',
    result.changed ? `changed since the work started: ${result.changed.join(', ')}` : undefined,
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
      <li v-for="result in run.results" :key="result.id" :class="`tone-${look(result).tone}`">
        <span class="line">
          <component :is="look(result).icon" aria-hidden="true" />
          <span><b>{{ result.id }}</b> {{ detail(result) }}</span>
        </span>
        <button
          v-if="result.changed && may('approve')"
          type="button" class="button small" :disabled="busy"
          title="If you changed it, or the project asks for it. It no longer counts as changed then."
          @click="accept(result.id)"
        >
          Accept {{ result.changed.join(', ') }} as it is
        </button>
        <code v-if="result.command">{{ result.command }}</code>
        <pre v-if="result.output" tabindex="0">{{ result.output }}</pre>
      </li>
    </ul>
    <ErrorNote :error="error" />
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
button { justify-self: start; overflow-wrap: anywhere; white-space: normal; height: auto; }
code { overflow-wrap: anywhere; font-size: 10px; line-height: 14px; }
pre {
  margin: 0; padding: 6px; max-height: 180px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere;
  font-size: 10px; line-height: 14px; background: var(--sunken); border: 1px solid var(--border); border-radius: var(--radius);
}
</style>
