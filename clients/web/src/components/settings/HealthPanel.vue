<script setup lang="ts">
/** What `ai-office doctor` and `ai-office logs` show, and restarting the office. */
import type { Diagnosis } from '@svanschooten/ai-office-contract';
import { Stethoscope } from '@lucide/vue';
import { nextTick, ref, watch } from 'vue';
import { LOG_LINES, useDaemonLog, useDoctor } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import RestartButtons from './RestartButtons.vue';

const doctor = useDoctor();
const log = useDaemonLog();

const LOOKS: Record<Diagnosis['checks'][number]['status'], { tone: string; label: string }> = {
  ok: { tone: 'ok', label: 'OK' },
  warn: { tone: 'warn', label: 'Warning' },
  fail: { tone: 'danger', label: 'Failed' },
};

// It follows the end, unless you scrolled up to read
const page = ref<HTMLElement | null>(null);
watch(
  () => log.data.value,
  async () => {
    const before = page.value;
    const atEnd = before === null || before.scrollHeight - before.scrollTop - before.clientHeight < 20;
    await nextTick();
    if (atEnd && page.value !== null) page.value.scrollTop = page.value.scrollHeight;
  },
  { immediate: true }
);
</script>

<template>
  <div class="stack-3 tab-panel">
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
      <ul v-if="doctor.data.value" class="checks">
        <li v-for="(check, i) in doctor.data.value" :key="i">
          <span class="badge" :class="`tone-${LOOKS[check.status].tone}`">{{ LOOKS[check.status].label }}</span>
          <span><b>{{ check.name }}</b>: {{ check.message }}</span>
        </li>
      </ul>
    </section>
    <section class="panel stack-3">
      <header class="row">
        <h2 class="grow">Restart</h2>
        <RestartButtons />
      </header>
      <p class="muted">
        The office comes back with the settings as saved. <b>When idle</b> waits until the running turns
        are done, and starts no new ones meanwhile. <b>Now</b> gives them a moment, then breaks them off.
      </p>
    </section>
    <section class="panel stack-3">
      <header class="row">
        <h2 class="grow">Daemon log</h2>
        <span class="muted small">The last {{ LOG_LINES }} lines</span>
      </header>
      <ErrorNote :error="log.error.value" />
      <p v-if="log.data.value?.length === 0" class="empty">Nothing is logged yet.</p>
      <pre v-else-if="log.data.value" ref="page" class="log" tabindex="0" aria-label="Daemon log">{{ log.data.value.join('\n') }}</pre>
    </section>
  </div>
</template>

<style scoped>
.small { font-size: 12px; }
.checks { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.checks li { display: grid; grid-template-columns: 72px minmax(0, 1fr); gap: 8px; align-items: start; overflow-wrap: anywhere; }
.checks .badge { justify-self: start; }
.log {
  margin: 0; max-height: 420px; overflow: auto; padding: 8px 10px; background: var(--sunken); border-radius: var(--radius);
  font-size: var(--size-code); line-height: 18px; white-space: pre-wrap; overflow-wrap: anywhere;
}
</style>
