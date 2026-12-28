<script setup lang="ts">
/** What a folder already holds that the office will follow, for the user to agree to. */
import type { HeldFile } from '@/lib/office-files';
import { TriangleAlert } from '@lucide/vue';

defineProps<{ files: readonly HeldFile[] }>();
</script>

<template>
  <div class="note tone-warn" role="alert">
    <TriangleAlert aria-hidden="true" />
    <div>
      This folder already holds files the office will follow. A position
      template can give workers tools and the network. Agents may have written
      them, so look at them first, and remove what you don't want.
      <ul>
        <li v-for="file in files" :key="file.path + file.message">
          <span class="mono">{{ file.path }}</span> ({{ file.message }})
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
ul { margin: var(--space-2) 0 0; padding-left: var(--space-4); }
li { overflow-wrap: anywhere; }
</style>
