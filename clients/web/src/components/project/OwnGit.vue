<script setup lang="ts">
/** A project's work on a branch of the user's own git: seen first, then committed, and pushed once they agree again. */
import { ApiRequestError, type ProjectCommit } from '@svanschooten/ai-office-contract';
import { GitCommitHorizontal, RefreshCw } from '@lucide/vue';
import { computed, reactive, ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useCommitPreview, useCommits, useProject } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import PushCommit from '@/components/project/PushCommit.vue';
import RelTime from '@/components/RelTime.vue';
import { useAction } from '@/lib/action';
import { count, LEFT_OUT, visible } from '@/lib/files';

const props = defineProps<{ projectId: string }>();

const project = useProject(() => props.projectId);
const commits = useCommits(() => props.projectId);

/** Empty for the one the office picks. */
const branch = ref('');
const named = computed(() => (branch.value.trim() === '' ? {} : { branch: branch.value.trim() }));
/** Not to commit, by path. */
const left = reactive(new Set<string>());

const all = useCommitPreview(() => props.projectId, named);
/** Of a very long list only the first are here, so none can be picked. */
const pickable = computed(() => all.data.value !== undefined && all.data.value.count === all.data.value.files.length);
const picked = computed(() => (all.data.value?.files ?? []).map(f => f.path).filter(path => !left.has(path)));
const some = computed(() => pickable.value && picked.value.length < all.data.value!.count);
const part = useCommitPreview(
  () => props.projectId,
  () => (some.value && picked.value.length > 0 ? { ...named.value, files: picked.value } : undefined)
);
/** What a commit would be, as it is on the screen. */
const shown = computed(() => (some.value ? part.data.value : all.data.value));
const files = computed(() => count(some.value ? picked.value.length : (all.data.value?.count ?? 0), 'file'));
/** Nothing went wrong: there is nothing to commit, or no repository to do it in. */
const why = computed(() => {
  const problem = all.error.value;
  return problem instanceof ApiRequestError && problem.code === 'conflict' ? visible(problem.message) : undefined;
});
const looking = computed(() => all.isFetching.value || part.isFetching.value);

const pick = (path: string, event: Event) => {
  if ((event.target as HTMLInputElement).checked) left.delete(path);
  else left.add(path);
};

/** Unset until the user changes it. */
const typed = ref<string>();
const message = computed({
  get: () => typed.value ?? shown.value?.message ?? '',
  set: text => (typed.value = text),
});

const { busy, error, run } = useAction();
const commit = async () => {
  const { branch: to, version } = shown.value!;
  const body = { branch: to, version, message: message.value, ...(some.value ? { files: picked.value } : {}) };
  if (await run(() => api.postProjectsByIdCommits(props.projectId, body), [keys.files(props.projectId)])) {
    typed.value = undefined;
    left.clear();
  }
};
const signOff = async (event: Event) => {
  const box = event.target as HTMLInputElement;
  const withoutSignOff = !box.checked;
  // The message is another then
  const ok = await run(() => api.patchProjectsById(props.projectId, { withoutSignOff }), [keys.projects, keys.project(props.projectId)]);
  if (!ok) box.checked = withoutSignOff;
};

const made = computed(() => [...(commits.data.value ?? [])].reverse());
/** The last of its branch: a push takes those before it along. */
const isLast = (one: ProjectCommit) => made.value.find(c => c.branch === one.branch)?.id === one.id;

const SIGN = { added: 'tone-ok', changed: 'tone-info', removed: 'tone-danger' } as const;
</script>

<template>
  <div class="git stack-3">
    <p class="muted">Put the project’s work on a branch of its own in your git repository. Your own branch, your files and what you had staged stay as they are.</p>

    <div class="row end">
      <label class="field grow">
        <span>Branch</span>
        <input v-model.lazy="branch" class="input mono" :placeholder="all.data.value?.branch ?? 'Named after the project'" maxlength="200" spellcheck="false" autocapitalize="off" />
      </label>
      <button type="button" class="button" :disabled="looking" @click="all.refetch(); some && part.refetch()"><RefreshCw aria-hidden="true" />Look again</button>
    </div>
    <p v-if="why" class="empty" role="status">{{ why }}</p>
    <ErrorNote v-else :error="all.error.value ?? part.error.value" />
    <p v-if="all.isLoading.value" class="muted" role="status">Looking at the files…</p>

    <template v-if="all.data.value && !all.error.value">
      <p>
        {{ files }}, on
        <template v-if="all.data.value.isNew">a new branch <span class="mono">{{ visible(all.data.value.branch) }}</span><template v-if="all.data.value.onto"> from commit <span class="mono">{{ all.data.value.onto.slice(0, 10) }}</span></template></template>
        <template v-else>top of the branch <span class="mono">{{ visible(all.data.value.branch) }}</span></template>.
      </p>
      <ul class="list" aria-label="Files to commit">
        <li v-for="file in all.data.value.files" :key="file.path">
          <label class="line">
            <input v-if="pickable" type="checkbox" :checked="!left.has(file.path)" @change="pick(file.path, $event)" />
            <span class="badge" :class="SIGN[file.change]">{{ file.change }}</span>
            <span class="mono path">{{ visible(file.path) }}</span>
            <span v-if="file.yours" class="badge tone-warn">has work of yours</span>
          </label>
        </li>
      </ul>
      <p v-if="!pickable" class="muted">And {{ all.data.value.count - all.data.value.files.length }} more. To pick from so many, use <code>ai-office git commit --file</code>.</p>
      <p v-if="all.data.value.files.some(f => f.yours)" class="note tone-warn">Those with work of yours were not as in your last commit when the project began. Untick them to leave them out.</p>
      <p v-if="all.data.value.leftOut.length" class="muted wrap">
        Never in it: <template v-for="(file, i) in all.data.value.leftOut" :key="file.path"><template v-if="i > 0">, </template><span class="mono">{{ visible(file.path) }}</span> ({{ LEFT_OUT[file.why] }})</template>.
      </p>
      <p v-if="all.data.value.working" class="note tone-warn">The team is still at work: files may be half done.</p>
      <p v-if="all.data.value.hooks" class="note tone-info">Your repository has hooks. The office runs none of them.</p>

      <form class="stack-3" @submit.prevent="commit">
        <label class="field">
          <span>Message, by {{ visible(all.data.value.author) }}</span>
          <textarea v-model="message" class="textarea mono" rows="8" maxlength="20000" spellcheck="false" />
        </label>
        <div class="row">
          <button v-if="typed !== undefined" type="button" class="button small" @click="typed = undefined">Back to the office’s text</button>
          <label v-if="project.data.value" class="row">
            <input type="checkbox" :checked="project.data.value.project.withoutSignOff !== true" :disabled="busy || !may('approve')" @change="signOff" />
            <span>Say below it how the office made this</span>
          </label>
        </div>
        <ErrorNote :error="error" />
        <button type="submit" class="button primary start" :disabled="busy || looking || !may('approve') || shown === undefined || picked.length === 0 || message.trim() === ''">
          <GitCommitHorizontal aria-hidden="true" />Commit {{ files }}
        </button>
      </form>
    </template>

    <ErrorNote :error="commits.error.value" />
    <section v-if="made.length" class="stack" aria-label="Commits">
      <h3>Commits</h3>
      <ul class="list">
        <li v-for="one in made" :key="one.id" class="line">
          <div class="path">
            <b>{{ visible(one.title) }}</b>
            <div class="muted">
              <span class="mono">{{ one.commit.slice(0, 10) }}</span> on <span class="mono">{{ visible(one.branch) }}</span>, <RelTime :at="one.createdAt" />
              <template v-if="one.pushedTo">, pushed to <span class="mono">{{ visible(one.pushedTo) }}</span></template>
            </div>
          </div>
          <PushCommit v-if="may('approve') && isLast(one)" :commit="one" />
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.git { grid-template-columns: minmax(0, 1fr); }
p, h3 { margin: 0; }
.end { align-items: end; }
.grow { flex: 1; min-width: 0; }
.input { width: 100%; min-width: 0; }
.wrap { overflow-wrap: anywhere; }
.start { justify-self: start; }
.list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
.line { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border: 1px solid var(--border); border-radius: var(--radius); }
.path { flex: 1; min-width: 0; overflow-wrap: anywhere; }
</style>
