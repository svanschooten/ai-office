<script setup lang="ts">
/**
 * What came by Android's share menu (ADR-044): asks what it is for, then shows
 * that form with the files in it. Any website can post to the share, so nothing
 * goes to the office before a choice, and nothing is sent but by the form.
 * Names are shown as text only.
 */
import { File as FileIcon, Image } from '@lucide/vue';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { may } from '@/api/client';
import { useInbox, useProjects } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import InboxMessage from '@/components/InboxMessage.vue';
import NewJobForm from '@/components/NewJobForm.vue';
import NewProjectForm from '@/components/NewProjectForm.vue';
import ChangeForm from '@/components/project/ChangeForm.vue';
import ProjectMessages from '@/components/project/ProjectMessages.vue';
import { addFiles, size, smallPicture, takeOff, trayOf, type SentWith, type Tray } from '@/lib/attachments';
import { newJob } from '@/lib/drafts';
import { canAnswer, senderOf } from '@/lib/inbox';
import { forgetShare, share } from '@/lib/share';
import { ENDED } from '@/lib/states';

const router = useRouter();
const projects = useProjects();
const inbox = useInbox();

const nameOf = (id: string | undefined) => projects.data.value?.find(p => p.id === id)?.name ?? id ?? '';
const questions = computed(() =>
  may('interact') ? (inbox.data.value ?? []).filter(item => canAnswer(item) && item.projectId) : []
);
/** Those with a manager to write to. */
const running = computed(() =>
  may('interact') ? (projects.data.value ?? []).filter(p => p.kind !== 'job' && !ENDED.includes(p.status) && p.status !== 'archived') : []
);
const completed = computed(() => (may('approve') ? (projects.data.value ?? []).filter(p => p.status === 'completed') : []));

interface Choice {
  key: string;
  title: string;
  hint: string;
}
const choices = computed<Choice[]>(() => [
  ...(may('approve')
    ? [
        { key: 'job', title: 'A new small job', hint: 'One worker does it' },
        { key: 'project', title: 'A new project', hint: 'With a team and a plan' },
      ]
    : []),
  ...questions.value.map(item => ({
    key: `answer ${item.id}`,
    title: `Answer: ${item.text.length > 80 ? `${item.text.slice(0, 80)}…` : item.text}`,
    hint: `${senderOf(item)}, ${nameOf(item.projectId)}`,
  })),
  ...(running.value.length ? [{ key: 'message', title: 'A message about a project', hint: 'To its project manager or the CEO' }] : []),
  ...(completed.value.length ? [{ key: 'change', title: 'A change to a finished project', hint: 'It goes on at once' }] : []),
]);

const picked = ref('');
const project = ref('');
const among = computed(() => (picked.value === 'message' ? running.value : picked.value === 'change' ? completed.value : []));
watch(among, list => {
  if (!list.some(p => p.id === project.value)) project.value = list[0]?.id ?? '';
});

/** What was chosen to go on with, and the files this page put in its tray. */
const chosen = ref<{ key: string; project: string; tray: Tray; added: number[] }>();
const question = computed(() => inbox.data.value?.find(item => `answer ${item.id}` === chosen.value?.key));
const left = computed(() => chosen.value?.tray.items.some(item => chosen.value!.added.includes(item.key)) === true);
const change = ref('');

/** Where the files go, and what they are sent with. */
function target(key: string, id: string): [string, SentWith] | undefined {
  if (key === 'job') return ['job', { for: 'job', position: newJob.position.trim() }];
  if (key === 'project') return ['project', { for: 'project' }];
  if (key === 'message' || key === 'change') return id === '' ? undefined : [`${key} ${id}`, { for: key, project: id }];
  const item = questions.value.find(i => `answer ${i.id}` === key);
  return item?.projectId === undefined ? undefined : [key, { for: 'answer', project: item.projectId }];
}

function goOn() {
  const to = target(picked.value, project.value);
  if (to === undefined) return;
  const [name, sent] = to;
  const tray = trayOf(name);
  const before = new Set(tray.items.map(item => item.key));
  // Only now do they go to the office
  addFiles(tray, share.files, sent);
  const added = tray.items.map(item => item.key).filter(key => !before.has(key));
  chosen.value = { key: picked.value, project: project.value, tray, added };
}

/** Take off what was put in and not sent. */
function back() {
  const now = chosen.value;
  if (now === undefined) return;
  for (const item of [...now.tray.items]) {
    if (now.added.includes(item.key)) takeOff(now.tray, item);
  }
  chosen.value = undefined;
}

async function cancel() {
  back();
  forgetShare();
  await router.push('/inbox');
}
const created = (id: string) => router.push(`/projects/${id}`);

onBeforeUnmount(() => {
  back();
  forgetShare();
});

const thumbs = ref<(string | undefined)[]>([]);
watch(
  () => share.files,
  async files => {
    thumbs.value = await Promise.all(files.map(file => (file.type.startsWith('image/') ? smallPicture(file) : undefined)));
  },
  { immediate: true }
);
</script>

<template>
  <div class="page share">
    <template v-if="share.state === 'waiting'">
      <p class="muted" role="status">Getting what you shared…</p>
    </template>

    <template v-else-if="share.state === 'none'">
      <h1>Nothing to share</h1>
      <p>
        Nothing was kept on this phone. Share it again from the other app, or add the file with the buttons where you type,
        such as under <RouterLink to="/projects">Projects</RouterLink>.
      </p>
    </template>

    <template v-else-if="!chosen">
      <div>
        <h1>What is it for?</h1>
        <p class="sub">Shared with the office. Nothing is sent yet.</p>
      </div>
      <ul class="files">
        <li v-for="(file, i) in share.files" :key="i" class="panel">
          <img v-if="thumbs[i]" :src="thumbs[i]" alt="" class="thumb" />
          <span v-else class="thumb" aria-hidden="true"><Image v-if="file.type.startsWith('image/')" /><FileIcon v-else /></span>
          <span class="about"><b>{{ file.name }}</b><span class="muted">{{ size(file.size) }}</span></span>
        </li>
      </ul>
      <ErrorNote :error="projects.error.value ?? inbox.error.value" />
      <form class="stack-3" @submit.prevent="goOn">
        <fieldset class="choices">
          <legend class="sr-only">What it is for</legend>
          <label v-for="choice in choices" :key="choice.key" class="panel choice">
            <input v-model="picked" type="radio" name="for" :value="choice.key" />
            <span class="about"><b>{{ choice.title }}</b><span class="muted">{{ choice.hint }}</span></span>
          </label>
        </fieldset>
        <label v-if="among.length" class="field">
          <span class="label">Which project</span>
          <select v-model="project" class="input">
            <option v-for="p in among" :key="p.id" :value="p.id">{{ p.name ?? p.id }}</option>
          </select>
        </label>
        <p v-if="!choices.length && projects.data.value" class="muted">Your sign-in may not send anything.</p>
        <div class="actions">
          <button type="button" class="button ghost" @click="cancel">Cancel</button>
          <button type="submit" class="button primary" :disabled="!target(picked, project)">Go on</button>
        </div>
      </form>
    </template>

    <template v-else>
      <div class="row">
        <button type="button" class="button small" @click="back">Choose something else</button>
        <span class="grow" />
        <button type="button" class="button ghost small" @click="cancel">Cancel</button>
      </div>
      <template v-if="chosen.key === 'job'">
        <h1>New small job</h1>
        <NewJobForm @created="created" />
      </template>
      <template v-else-if="chosen.key === 'project'">
        <h1>New project</h1>
        <NewProjectForm @created="created" />
      </template>
      <template v-else-if="chosen.key === 'message'">
        <h1>A message about {{ nameOf(chosen.project) }}</h1>
        <ProjectMessages :project-id="chosen.project" />
      </template>
      <template v-else-if="chosen.key === 'change'">
        <h1>A change to {{ nameOf(chosen.project) }}</h1>
        <ChangeForm v-model:text="change" :project="{ id: chosen.project }" @asked="created(chosen.project)" @cancel="back" />
      </template>
      <template v-else>
        <h1>Your answer</h1>
        <InboxMessage v-if="question" :item="question" :project="nameOf(question.projectId)" />
        <p v-else-if="left" role="status">That question no longer waits. Nothing was sent.</p>
        <p v-else role="status">Sent. <RouterLink to="/inbox">Back to the inbox</RouterLink></p>
      </template>
    </template>
  </div>
</template>

<style scoped>
.share { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); align-content: start; max-width: 640px; overflow-wrap: anywhere; }
h1, p { margin: 0; }
.files { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
.files li, .choice { display: flex; align-items: center; gap: var(--space-2); }
.choices { border: 0; margin: 0; padding: 0; display: grid; gap: var(--space-2); min-width: 0; }
.choice { cursor: pointer; min-height: 44px; }
.choice:has(input:checked) { border-color: var(--accent-fg); }
.about { min-width: 0; display: grid; font-size: 13px; }
.thumb { width: 48px; height: 48px; flex: none; object-fit: cover; border-radius: var(--radius); display: grid; place-items: center; color: var(--text-muted); }
.thumb svg { width: 22px; height: 22px; }
.actions { display: flex; justify-content: flex-end; gap: var(--space-2); }
</style>
