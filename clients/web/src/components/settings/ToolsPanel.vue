<script setup lang="ts">
/** The tools of the workers that need setting up: for now, searching the web. */
import WebSearchSettings from './WebSearchSettings.vue';
</script>

<template>
  <div class="stack-3 tab-panel">
    <p class="muted">
      Tools of the workers that need something of you before they work. Which
      workers may use them is in their position's template.
    </p>
    <WebSearchSettings />
  </div>
</template>
