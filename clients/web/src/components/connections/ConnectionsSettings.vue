<script setup lang="ts">
/** The services workers can use, through MCP. */
import { Plus } from '@lucide/vue';
import { ref } from 'vue';
import { may } from '@/api/client';
import { useConnections } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import SettingsDialog from '@/components/settings/SettingsDialog.vue';
import ConnectionCard from './ConnectionCard.vue';
import ConnectionForm from './ConnectionForm.vue';

const connections = useConnections();
const adding = ref(false);
/** The one just added opens with its tools: they are all off. */
const fresh = ref<string | undefined>(undefined);

function added(id: string) {
  fresh.value = id;
  adding.value = false;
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
    <SettingsDialog v-model:open="adding" title="Add a connection" description="Its tools are all off until you turn them on.">
      <ConnectionForm @added="added">
        <button type="button" class="button ghost" @click="adding = false">Cancel</button>
      </ConnectionForm>
    </SettingsDialog>
  </section>
</template>

<style scoped>
.connections { grid-template-columns: minmax(0, 1fr); }
.connections header { flex-wrap: wrap; }
</style>
