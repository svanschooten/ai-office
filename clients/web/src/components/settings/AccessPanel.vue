<script setup lang="ts">
/** Who may get into the office: the signed-in browsers, and the tokens. */
import { may } from '@/api/client';
import AccessTokens from './AccessTokens.vue';
import BrowserSessions from './BrowserSessions.vue';
</script>

<template>
  <div v-if="may('admin')" class="stack-3 tab-panel">
    <BrowserSessions />
    <AccessTokens />
  </div>
  <p v-else class="empty">Only a token with the admin scope shows who may get in.</p>
</template>
