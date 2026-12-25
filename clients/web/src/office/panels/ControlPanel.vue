<script setup lang="ts">
/** The control panel: the settings and the health of the office, as on the settings page. */
import { ref } from 'vue';
import HealthPanel from '@/components/settings/HealthPanel.vue';
import OfficePanel from '@/components/settings/OfficePanel.vue';

const shown = ref<'settings' | 'health'>('settings');
</script>

<template>
  <div class="row">
    <div class="segmented" role="group" aria-label="Control panel">
      <button type="button" :aria-pressed="shown === 'settings'" @click="shown = 'settings'">Settings</button>
      <button type="button" :aria-pressed="shown === 'health'" @click="shown = 'health'">Health and log</button>
    </div>
    <span class="grow" />
    <RouterLink to="/settings/templates" class="button small ghost">Message templates</RouterLink>
  </div>
  <OfficePanel v-if="shown === 'settings'" />
  <HealthPanel v-else />
</template>
