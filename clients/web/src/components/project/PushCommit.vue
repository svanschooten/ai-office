<script setup lang="ts">
/** The button that pushes a commit and its branch: it asks first, with the address and all that goes along. */
import type { ProjectCommit } from '@svanschooten/ai-office-contract';
import { Upload } from '@lucide/vue';
import { computed, ref } from 'vue';
import { api } from '@/api/client';
import { useCommits, usePush } from '@/api/queries';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import { count, visible } from '@/lib/files';

const props = defineProps<{ commit: ProjectCommit }>();

const push = usePush(() => props.commit.projectId, () => props.commit.id);
const commits = useCommits(() => props.commit.projectId);
const remotes = computed(() => push.data.value?.remotes ?? []);

const chosen = ref<string>();
const to = computed(() => {
  const named = (name: string | undefined) => remotes.value.find(r => r.name === name);
  return named(chosen.value) ?? named('origin') ?? remotes.value[0];
});
const send = async () => {
  const { name, url } = to.value!;
  await api.postProjectsByIdCommitsByCommitPush(props.commit.projectId, props.commit.id, { remote: name, url });
  await commits.refetch();
};
</script>

<template>
  <ErrorNote v-if="push.error.value" :error="push.error.value" />
  <ActionDialog v-else-if="to && (remotes.length > 1 || commit.pushedTo !== to.url)" label="Push" title="Push this branch" confirm="Push it" variant="primary" small :action="send">
    <template #icon><Upload aria-hidden="true" /></template>
    <div class="stack-3">
      <label v-if="remotes.length > 1" class="field">
        <span>Where to</span>
        <select class="select" :value="to.name" @change="chosen = ($event.target as HTMLSelectElement).value">
          <option v-for="one in remotes" :key="one.name" :value="one.name">{{ visible(one.name) }}</option>
        </select>
      </label>
      <p>
        “{{ visible(commit.title) }}” (<span class="mono">{{ commit.commit.slice(0, 10) }}</span>), to the branch <span class="mono">{{ visible(commit.branch) }}</span> at <span class="mono">{{ visible(to.url) }}</span>.
      </p>
      <div v-if="to.along.count > 0" class="note tone-warn">
        <div>
          {{ count(to.along.count, 'commit') }} of your own {{ to.along.count === 1 ? 'goes' : 'go' }} along, as your git doesn’t know {{ to.along.count === 1 ? 'it' : 'them' }} to be there yet:
          <ul>
            <li v-for="one in to.along.commits" :key="one.commit"><span class="mono">{{ one.commit.slice(0, 10) }}</span> {{ visible(one.title) }}</li>
            <li v-if="to.along.count > to.along.commits.length">and {{ to.along.count - to.along.commits.length }} more</li>
          </ul>
        </div>
      </div>
      <p>Your own login is used. What is pushed can’t be taken back.</p>
    </div>
  </ActionDialog>
</template>

<style scoped>
p { margin: 0; overflow-wrap: anywhere; }
.stack-3 { grid-template-columns: minmax(0, 1fr); }
.note { overflow-wrap: anywhere; }
ul { margin: 4px 0 0; padding-left: var(--space-4); max-height: 30vh; overflow: auto; }
</style>
