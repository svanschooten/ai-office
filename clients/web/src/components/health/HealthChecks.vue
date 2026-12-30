<script setup lang="ts">
/** What `ai-office doctor` shows, when asked for: what is wrong first. */
import type { Diagnosis } from '@svanschooten/ai-office-contract';
import { Stethoscope } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useDoctor } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import { visible, visibleLine } from '@/lib/connections';

const doctor = useDoctor();

type Check = Diagnosis['checks'][number];
const LOOKS: Record<Check['status'], { tone: string; label: string }> = {
  ok: { tone: 'ok', label: 'OK' },
  warn: { tone: 'warn', label: 'Warning' },
  fail: { tone: 'danger', label: 'Failed' },
};

/** More fine ones than this would bury the rest, so they are folded. */
const UNFOLDED = 3;
const all = ref(false);

const withStatus = (status: Check['status']) => doctor.data.value?.filter(c => c.status === status) ?? [];
const fails = computed(() => withStatus('fail'));
const warns = computed(() => withStatus('warn'));
/** One with lines lists things to know, such as the projects that wait for you. */
const lists = (check: Check) => check.message.includes('\n');
const telling = computed(() => withStatus('ok').filter(lists));
const fine = computed(() => withStatus('ok').filter(check => !lists(check)));
const folds = computed(() => fine.value.length > UNFOLDED);
const shown = computed(() => [
  ...fails.value,
  ...warns.value,
  ...telling.value,
  ...(folds.value && !all.value ? [] : fine.value),
]);

const summary = computed(() => {
  const broken = fails.value.length;
  const look = warns.value.length;
  const things = (n: number) => `${n} ${n === 1 ? 'thing' : 'things'}`;
  if (broken > 0) {
    return `${things(broken)} ${broken === 1 ? 'is' : 'are'} broken${look > 0 ? `, ${look} to look at` : ''}.`;
  }
  return look > 0 ? `${things(look)} to look at.` : 'Nothing is wrong.';
});
</script>

<template>
  <section class="panel stack-3">
    <header class="row">
      <h2 class="grow">Check-up</h2>
      <span v-if="doctor.data.value && !doctor.isFetching.value" class="muted small">
        <RelTime :at="new Date(doctor.dataUpdatedAt.value).toISOString()" />
      </span>
      <button class="button" type="button" :disabled="doctor.isFetching.value" @click="doctor.refetch()">
        <Stethoscope aria-hidden="true" />{{ doctor.isFetching.value ? 'Checking…' : 'Check the office' }}
      </button>
    </header>
    <p class="muted">
      Checks the configuration, the sandbox, the files and the database, and asks every backend for an
      answer. One that doesn't answer makes it take longer.
    </p>
    <ErrorNote :error="doctor.error.value" />
    <template v-if="doctor.data.value">
      <p class="summary">{{ summary }}</p>
      <ul v-if="shown.length" class="checks">
        <li v-for="(check, i) in shown" :key="i">
          <span class="badge" :class="`tone-${LOOKS[check.status].tone}`">{{ LOOKS[check.status].label }}</span>
          <span><b>{{ visibleLine(check.name) }}</b>: <span class="message">{{ visible(check.message) }}</span></span>
        </li>
      </ul>
      <button v-if="folds" type="button" class="button small ghost fold" :aria-expanded="all" @click="all = !all">
        {{ all ? 'Hide' : 'Show' }} {{ fine.length }} that are fine
      </button>
    </template>
  </section>
</template>

<style scoped>
.small { font-size: 12px; }
.summary { margin: 0; }
.checks { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.checks li { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 8px; align-items: start; overflow-wrap: anywhere; }
.checks .badge { justify-self: start; }
/* The daemon's own lines, such as one for each project that stands still */
.message { white-space: pre-wrap; }
.fold { justify-self: start; }
</style>
