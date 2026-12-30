<script setup lang="ts">
/** What a project has from outside, to change where the user may, and what went out. */
import type { Project, ProjectConnections } from '@svanschooten/ai-office-contract';
import { computed, reactive, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useOutside } from '@/api/queries';
import { useAction } from '@/lib/action';
import { copyOutside, describeGrants, sameOutside, unfinished, type Outside } from '@/lib/outside';
import ErrorNote from '../ErrorNote.vue';
import OutgoingList from './OutgoingList.vue';
import OutsideFields from './OutsideFields.vue';

const props = defineProps<{ project: Project }>();
const outside = useOutside(() => props.project.id);
const { busy, error, run } = useAction();

const form = reactive<Outside>({ connections: [], web: true });
/** What the form was taken from: while it differs from that, the user is editing. */
const base = ref<ProjectConnections>();
const take = (now: ProjectConnections) => {
  Object.assign(form, copyOutside(now));
  base.value = now;
};
watch(
  [() => props.project.id, () => outside.data.value],
  ([id, now], [was]) => {
    if (id !== was) {
      base.value = undefined;
      error.value = null;
    }
    if (now !== undefined && (base.value === undefined || sameOutside(form, base.value) || sameOutside(form, now))) take(now);
  },
  { immediate: true }
);

const changed = computed(() => base.value !== undefined && !sameOutside(form, base.value));
const elsewhere = computed(() => changed.value && outside.data.value !== undefined && !sameOutside(outside.data.value, base.value!));
const save = () => {
  const id = props.project.id;
  return run(async () => {
    const saved = await api.putProjectsByIdConnections(id, copyOutside(form));
    if (id === props.project.id) base.value = saved;
  }, [keys.outside(id)]);
};
</script>

<template>
  <div v-if="project.status !== 'archived'" class="stack outside">
    <ErrorNote :error="outside.error.value" />
    <template v-if="base">
      <form v-if="may('approve')" class="stack" @submit.prevent="save">
        <OutsideFields :model-value="form" plain :single="project.kind === 'job'" :disabled="busy" />
        <p v-if="elsewhere" class="note tone-warn" role="status">
          This was changed elsewhere while you were editing. Saving replaces it.
          <button type="button" class="button small" @click="take(outside.data.value!)">Show what it has now</button>
        </p>
        <ErrorNote :error="error" />
        <div class="row">
          <button type="submit" class="button small primary" :disabled="busy || !changed || unfinished(form.connections)">Save</button>
          <span class="muted hint">It counts from the next turn of its workers.</span>
        </div>
      </form>
      <template v-else>
        <p>{{ base.connections.length === 0 ? 'No connections.' : `Connections: ${describeGrants(base.connections)}` }}</p>
        <p>The web is {{ base.web ? 'on' : 'off' }} for its workers.</p>
      </template>
      <p v-if="base.connections.length > 0" class="muted hint">
        What workers read goes to the models they run on<template v-if="base.backends.length > 0">: {{ base.backends.join(', ') }}</template>.
      </p>
    </template>
    <OutgoingList :key="project.id" :project="project.id" />
  </div>
</template>

<style scoped>
.outside { overflow-wrap: anywhere; }
.hint { font-size: 12px; }
.note { flex-wrap: wrap; margin: 0; }
</style>
