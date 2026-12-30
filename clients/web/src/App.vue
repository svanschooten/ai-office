<script setup lang="ts">
import { useQueryClient } from '@tanstack/vue-query';
import { watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { session } from './api/client';
import { startLive, stopLive } from './api/live';
import AppShell from './components/AppShell.vue';
import { forgetDrafts } from './lib/drafts';
import { unsubscribe } from './lib/push';

const client = useQueryClient();
const router = useRouter();
const route = useRoute();

watch(
  () => session.status,
  status => {
    if (status === 'signed-in') {
      startLive(client);
      return;
    }
    stopLive();
    client.clear();
    forgetDrafts();
    // The office no longer tells this browser, and nobody else may
    if (status === 'signed-out') void unsubscribe();
    // Before the first route is known the router itself asks to sign in, and
    // knows the page to go back to
    if (status === 'signed-out' && route.matched.length > 0 && route.meta['public'] !== true) {
      void router.push({ path: '/sign-in', query: { next: route.fullPath } });
    }
  },
  { immediate: true }
);
</script>

<template>
  <!-- Nothing until the first route is known: the shell would ask too soon -->
  <template v-if="route.matched.length === 0" />
  <RouterView v-else-if="route.meta['public']" />
  <AppShell v-else-if="session.status === 'signed-in'">
    <RouterView />
  </AppShell>
</template>
