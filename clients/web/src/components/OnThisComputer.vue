<script setup lang="ts">
/**
 * Says of this browser that it is on the office's own computer, or no longer.
 * `ai-office open` settles it by itself. Only offered on `localhost`: any other
 * address is elsewhere, and through an SSH tunnel you have to know.
 */
import { useQueryClient } from '@tanstack/vue-query';
import { computed } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useDesktop } from '@/api/queries';
import ActionDialog from '@/components/ActionDialog.vue';

const { offerOnly = false } = defineProps<{ /** Not how to stop, which the settings have. */ offerOnly?: boolean }>();

const desktop = useDesktop();
const client = useQueryClient();
const local = /^(localhost|127(\.\d+){3}|\[::1\])$/.test(window.location.hostname);
const state = computed(() => {
  const found = desktop.data.value;
  if (!may('admin') || !found?.available) return undefined;
  if (found.here) return offerOnly ? undefined : 'here';
  return local ? 'offer' : undefined;
});

async function say(onComputer: boolean) {
  await api.patchAuthSession({ onComputer });
  await Promise.all([keys.desktop, keys.browserSessions].map(queryKey => client.invalidateQueries({ queryKey })));
}
</script>

<template>
  <div v-if="state" class="row">
    <span class="muted">{{ state === 'here' ? 'This browser may open files on this computer, in the file browser and your editor.' : 'Are you at the computer the office runs on? Then files can open in your own programs.' }}</span>
    <ActionDialog
      v-if="state === 'offer'"
      label="Open files on this computer"
      small
      title="Are you at the office's own computer?"
      description="Files then open on the screen of the computer the office runs on. If you reach it through an SSH tunnel, you are on another one: leave this off, and download files instead."
      confirm="Yes, I am"
      :action="() => say(true)"
    />
    <ActionDialog
      v-else
      label="Stop opening files here"
      small
      title="Stop opening files here?"
      description="This browser can then only show and download files."
      confirm="Stop"
      :action="() => say(false)"
    />
  </div>
</template>
