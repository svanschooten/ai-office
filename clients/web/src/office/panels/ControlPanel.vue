<script setup lang="ts">
/** The control panel: the settings of the office, who may get in, and its health, as on the settings page. */
import { ref } from 'vue';
import AccessPanel from '@/components/settings/AccessPanel.vue';
import HealthPanel from '@/components/settings/HealthPanel.vue';
import NotificationSettings from '@/components/settings/NotificationSettings.vue';
import OfficePanel from '@/components/settings/OfficePanel.vue';

const shown = ref<'settings' | 'notifications' | 'access' | 'health'>('settings');
</script>

<template>
  <div class="row">
    <div class="segmented" role="group" aria-label="Control panel">
      <button type="button" :aria-pressed="shown === 'settings'" @click="shown = 'settings'">Settings</button>
      <button type="button" :aria-pressed="shown === 'notifications'" @click="shown = 'notifications'">Notifications</button>
      <button type="button" :aria-pressed="shown === 'access'" @click="shown = 'access'">Access</button>
      <button type="button" :aria-pressed="shown === 'health'" @click="shown = 'health'">Health and log</button>
    </div>
    <span class="grow" />
    <RouterLink to="/settings/templates" class="button small ghost">Message templates</RouterLink>
  </div>
  <OfficePanel v-if="shown === 'settings'" />
  <NotificationSettings v-else-if="shown === 'notifications'" />
  <AccessPanel v-else-if="shown === 'access'" />
  <HealthPanel v-else />
</template>
