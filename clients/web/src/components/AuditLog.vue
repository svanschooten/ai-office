<script setup lang="ts">
/** What the office recorded, and whether its chain of hashes still holds. */
import { ShieldCheck, ShieldX } from '@lucide/vue';
import { useInfiniteQuery, useQuery } from '@tanstack/vue-query';
import { computed } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import { dateTime, eventLabel, eventSummary, shortHash } from '@/lib/format';
import { useNames } from '@/lib/names';

const names = useNames();

const verify = useQuery({
  queryKey: [...keys.audit, 'verify'],
  queryFn: ({ signal }) => api.getEventsVerify({ signal }),
  staleTime: Infinity,
  // Each time it is opened it is as of then
  gcTime: 0,
});

const log = useInfiniteQuery({
  queryKey: [...keys.audit, 'log'],
  queryFn: ({ pageParam, signal }) =>
    api.getEventsLog(
      { limit: 100, order: 'newest', ...(pageParam ? { cursor: pageParam } : {}) },
      { signal }
    ),
  initialPageParam: '',
  getNextPageParam: last => last.nextCursor,
  staleTime: Infinity,
  // Each time it is opened it is as of then
  gcTime: 0,
});
const checking = computed(() => verify.isFetching.value || log.isRefetching.value);
/** Both, so that they are about the same events. */
const again = () => Promise.all([verify.refetch(), log.refetch()]);
const entries = computed(() => log.data.value?.pages.flatMap(p => p.items) ?? []);
</script>

<template>
  <ErrorNote :error="verify.error.value" />
  <div class="row">
    <span class="muted grow">Changing an event afterwards breaks the chain from there on.</span>
    <button class="button" type="button" :disabled="checking" @click="again()">
      <ShieldCheck aria-hidden="true" />Verify again
    </button>
  </div>
  <div v-if="verify.data.value" class="note" :class="verify.data.value.ok ? 'tone-ok' : 'tone-danger'">
    <ShieldCheck v-if="verify.data.value.ok" aria-hidden="true" />
    <ShieldX v-else aria-hidden="true" />
    <span v-if="verify.data.value.ok">
      The chain holds: <b class="mono">{{ verify.data.value.count }}</b> events, head
      <span class="mono">{{ shortHash(verify.data.value.head ?? '') }}</span>.
    </span>
    <span v-else>
      The chain is broken<template v-if="verify.data.value.seq"> at event <b class="mono">#{{ verify.data.value.seq }}</b></template>:
      {{ verify.data.value.reason }}
    </span>
  </div>
  <ErrorNote :error="log.error.value" />
  <section class="panel">
    <div class="table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th class="num">#</th>
            <th>When</th>
            <th>Event</th>
            <th>Actor</th>
            <th>What</th>
            <th>Hash</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="entry in entries" :key="entry.seq">
            <td class="num">{{ entry.seq }}</td>
            <td class="mono nowrap">{{ dateTime(entry.ts) }}</td>
            <td class="mono nowrap">{{ eventLabel(entry.type) }}</td>
            <td class="actor" :title="entry.actor">{{ names.actor(entry.actor) }}</td>
            <td>
              <RouterLink v-if="entry.projectId" :to="`/projects/${entry.projectId}`">{{ names.project(entry.projectId) }}</RouterLink>
              <span v-if="entry.projectId && eventSummary(entry.data)" class="muted"> · </span>{{ eventSummary(entry.data) }}
            </td>
            <td class="mono muted" :title="entry.hash">{{ shortHash(entry.hash) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="row more">
      <button
        v-if="log.hasNextPage.value"
        class="button"
        type="button"
        :disabled="log.isFetchingNextPage.value"
        @click="log.fetchNextPage()"
      >
        Load more
      </button>
    </div>
  </section>
</template>

<style scoped>
.nowrap { white-space: nowrap; }
.actor { max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.more { justify-content: center; margin-top: var(--space-2); }
</style>
