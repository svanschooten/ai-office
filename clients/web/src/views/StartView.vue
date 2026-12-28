<script setup lang="ts">
import { useRouter } from 'vue-router';
import { may } from '@/api/client';
import FirstRun from '@/components/start/FirstRun.vue';
import { notNow } from '@/lib/first-run';

const router = useRouter();
async function later() {
  notNow();
  await router.push('/inbox');
}
</script>

<template>
  <div class="page start">
    <div class="page-head">
      <div class="grow">
        <h1>Get the office going</h1>
        <p class="sub">Four steps to your first project. Skip what you want to do later.</p>
      </div>
      <button type="button" class="button" @click="later">Not now</button>
    </div>
    <FirstRun v-if="may('approve')" @created="router.push(`/projects/${$event}`)" />
    <p v-else class="empty">Starting a project takes a token with the <code>approve</code> scope.</p>
  </div>
</template>

<style scoped>
.start { max-width: 760px; }
</style>
