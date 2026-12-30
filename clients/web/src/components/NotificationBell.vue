<script setup lang="ts">
/** Tells what is new while the app is open; the button opens what is told, and how. */
import { Bell, BellOff } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useNotifications } from '@/api/queries';
import { useNotifier, useToldByWorker } from '@/lib/notifications';
import { popupState } from '@/lib/notifier';
import NotificationSettings from './settings/NotificationSettings.vue';
import SettingsDialog from './settings/SettingsDialog.vue';

useNotifier();
const byWorker = useToldByWorker();
const query = useNotifications();
const open = ref(false);
/** Popups are wanted, and don't come here. */
const missing = computed(() => query.data.value?.ways.popup === true && popupState.value !== 'granted' && !byWorker.value);
</script>

<template>
  <button
    class="button ghost small"
    type="button"
    :title="missing ? 'Notifications: no popups in this browser' : 'Notifications'"
    @click="open = true"
  >
    <component :is="missing ? BellOff : Bell" aria-hidden="true" /><span class="sr-only">Notifications</span>
  </button>
  <SettingsDialog v-model:open="open" title="Notifications" wide>
    <NotificationSettings />
  </SettingsDialog>
</template>
