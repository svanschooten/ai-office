<script setup lang="ts">
/** The services workers can use, through MCP. */
import { Plus } from '@lucide/vue';
import { computed, ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useConnections, useConnectionServices } from '@/api/queries';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import SettingsDialog from '@/components/settings/SettingsDialog.vue';
import { useAction } from '@/lib/action';
import ConnectionCard from './ConnectionCard.vue';
import ConnectionForm from './ConnectionForm.vue';

const connections = useConnections();
const services = useConnectionServices(() => may('admin'));
const hasClient = computed(() => (services.data.value ?? []).some(s => s.client_set === true));
const adding = ref(false);
/** The one just added opens with its tools: they are all off. */
const fresh = ref<string | undefined>(undefined);

function added(id: string) {
  fresh.value = id;
  adding.value = false;
}

const forgotten = useAction();
async function forgetClient() {
  if (!(await forgotten.run(() => api.deleteGoogleClient(), [keys.connectionServices]))) throw forgotten.error.value;
}
</script>

<template>
  <section class="panel stack-3 connections">
    <header class="row">
      <h2 class="grow">Connections</h2>
      <button v-if="may('admin')" type="button" class="button" @click="adding = true">
        <Plus aria-hidden="true" />Add a connection
      </button>
    </header>
    <p class="muted">
      Workers can use a service such as GitHub through MCP: the tools you turn on, in the projects
      you choose. A tool can also ask you before each call.
    </p>
    <ErrorNote :error="connections.error.value" />
    <p v-if="connections.data.value?.length === 0" class="empty">No connections yet.</p>
    <ConnectionCard v-for="c in connections.data.value ?? []" :key="c.id" :connection="c" :open="c.id === fresh" />
    <div v-if="hasClient" class="row google-client">
      <span class="grow muted lead">The office keeps your Google client ID and secret, to sign in with.</span>
      <ActionDialog
        label="Forget my Google client"
        title="Forget your Google client?"
        description="Connections that are signed in go on. To sign in for a new one, you give the ID and secret again."
        confirm="Forget it"
        variant="danger"
        small
        :action="forgetClient"
      />
    </div>
    <SettingsDialog v-model:open="adding" title="Add a connection" description="Its tools are all off until you turn them on.">
      <ConnectionForm @added="added">
        <button type="button" class="button ghost" @click="adding = false">Cancel</button>
      </ConnectionForm>
    </SettingsDialog>
  </section>
</template>

<style scoped>
.connections { grid-template-columns: minmax(0, 1fr); }
.connections header, .google-client { flex-wrap: wrap; }
</style>
