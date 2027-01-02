<script setup lang="ts">
/**
 * The files that stay hidden from workers because a link with a hidden name led
 * to them, and the way to show one again, with an admin sign-in only.
 */
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { computed } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';

const props = defineProps<{ projectId: string }>();

const query = useQuery({
  queryKey: computed(() => keys.hidden(props.projectId)),
  queryFn: ({ signal }) => api.getProjectsByIdHidden(props.projectId, { signal }),
  enabled: computed(() => may('admin')),
});
const files = computed(() => (may('admin') ? (query.data.value?.files ?? []) : []));
/** Such as a list on the office's PC that can't be read. */
const failed = computed(() => (may('admin') ? query.error.value : null));

const client = useQueryClient();
/** The dialog shows what goes wrong. */
async function show(target: string) {
  const id = props.projectId;
  await api.deleteProjectsByIdHidden(id, { target });
  await client.invalidateQueries({ queryKey: keys.hidden(id) });
}
</script>

<template>
  <section v-if="files.length > 0 || failed" class="stack">
    <h3>Hidden from workers</h3>
    <ErrorNote :error="failed" />
    <p v-if="files.length > 0" class="muted">A link with a hidden name, such as .env, led to these.</p>
    <div v-for="file in files" :key="`${file.pattern} ${file.target}`" class="row">
      <span class="mono grow">{{ file.target }}</span>
      <ActionDialog
        label="Show to workers"
        :title="`Let the workers read ${file.target} again?`"
        :description="`${file.target} is hidden because ${file.link} led to it, and may hold keys. Workers of this project can then read and change it, and what they read goes to their model. If a link with a hidden name still leads to it, it stays hidden.`"
        variant="danger"
        small
        :action="() => show(file.target)"
      />
    </div>
  </section>
</template>

<style scoped>
.grow { overflow-wrap: anywhere; }
</style>
