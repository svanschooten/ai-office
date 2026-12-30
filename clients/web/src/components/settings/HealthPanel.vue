<script setup lang="ts">
/** What `ai-office doctor` and `ai-office logs` show, and restarting the office. */
import { nextTick, ref, watch } from 'vue';
import { LOG_LINES, useDaemonLog } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import BackupsPanel from '@/components/health/BackupsPanel.vue';
import HealthChecks from '@/components/health/HealthChecks.vue';
import RestartButtons from './RestartButtons.vue';

const log = useDaemonLog();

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
    <HealthChecks />
    <BackupsPanel />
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
.log {
  margin: 0; max-height: 420px; overflow: auto; padding: 8px 10px; background: var(--sunken); border-radius: var(--radius);
  font-size: var(--size-code); line-height: 18px; white-space: pre-wrap; overflow-wrap: anywhere;
}
</style>
