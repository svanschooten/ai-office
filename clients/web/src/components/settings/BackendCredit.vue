<script setup lang="ts">
/** What credit is left at a backend's provider, or why that isn't known. */
import { RefreshCw } from '@lucide/vue';
import { useQueryClient } from '@tanstack/vue-query';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import { useCredit } from '@/api/settings';
import ErrorNote from '@/components/ErrorNote.vue';
import { useAction } from '@/lib/action';
import { creditText } from '@/lib/backends';
import { dateTime, timeAgo } from '@/lib/format';

const props = defineProps<{ id: string }>();

const credit = useCredit(() => props.id);
const client = useQueryClient();
const { busy, error, run } = useAction();
const readNow = () =>
  run(async () => {
    const { id } = props;
    client.setQueryData(keys.credit(id), await api.postBackendsByIdCredit(id));
  });
</script>

<template>
  <span v-if="!credit.data.value && !credit.error.value" class="muted">Reading…</span>
  <template v-if="credit.data.value">
    <template v-if="credit.data.value.state === 'told' || credit.data.value.state === 'unread'">
      <div class="row">
        <b v-if="credit.data.value.amounts">{{ creditText(credit.data.value.amounts) }}</b>
        <span v-else class="muted">Not read</span>
        <span v-if="credit.data.value.read_at" class="muted" :title="dateTime(credit.data.value.read_at)">
          read {{ timeAgo(credit.data.value.read_at) }}
        </span>
        <button class="button small ghost" type="button" title="Read now" :disabled="busy" @click="readNow">
          <RefreshCw aria-hidden="true" /><span class="sr-only">Read the credit of {{ id }} now</span>
        </button>
      </div>
      <div v-if="credit.data.value.problem" class="muted">{{ credit.data.value.problem }}</div>
    </template>
    <template v-else>
      <div class="muted">{{ credit.data.value.why }}</div>
      <details v-if="credit.data.value.other_key">
        <summary>About another key</summary>
        <p>{{ credit.data.value.other_key }}</p>
        <div class="row">
          <a v-for="link in credit.data.value.links" :key="link.url" :href="link.url" target="_blank" rel="noopener noreferrer">{{ link.text }}</a>
        </div>
      </details>
    </template>
  </template>
  <ErrorNote :error="error ?? credit.error.value" />
</template>

<style scoped>
.row { gap: var(--space-2); }
summary { cursor: pointer; }
details p { margin: var(--space-1) 0; }
</style>
