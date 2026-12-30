<script setup lang="ts">
/** The tools of the workers that need setting up: searching the web, and connections. */
import ConnectionsSettings from '../connections/ConnectionsSettings.vue';
import WebSearchSettings from './WebSearchSettings.vue';
</script>

<template>
  <div class="stack-3 tab-panel">
    <p class="muted">
      Tools of the workers that need something of you before they work. Which
      workers may search is in their position's template. A connection goes to
      the projects you choose.
    </p>
    <WebSearchSettings />
    <ConnectionsSettings />
  </div>
</template>
