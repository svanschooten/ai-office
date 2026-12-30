<script setup lang="ts">
/**
 * What the office remembers of the user (ADR-034): the drafts that wait for
 * them, the facts every worker gets, and whether the office may draft any.
 */
import { computed, ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useMemory, useMemoryProposals, useProjects } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import FactForm from '@/components/memory/FactForm.vue';
import FactProposal from '@/components/memory/FactProposal.vue';
import FactRow from '@/components/memory/FactRow.vue';
import { useAction } from '@/lib/action';

const memory = useMemory();
const proposals = useMemoryProposals();
const projects = useProjects();

const facts = computed(() => memory.data.value?.items ?? []);
const max = computed(() => memory.data.value?.max ?? 0);
const waiting = computed(() => proposals.data.value?.items ?? []);
const nameOf = (id: string) => {
  const project = projects.data.value?.find(p => p.id === id);
  return project && (project.name ?? project.id);
};

const typed = ref('');
const adding = useAction();
async function add(text: string) {
  if (await adding.run(() => api.postMemory({ text }), [keys.memory])) typed.value = '';
}

const suggesting = useAction();
async function suggest(event: Event) {
  const box = event.target as HTMLInputElement;
  const propose = box.checked;
  const saved = await suggesting.run(() => api.patchSettings({ memory: { propose } }), [keys.memory, keys.settings]);
  if (!saved) box.checked = !propose;
}
</script>

<template>
  <section v-if="waiting.length > 0" class="stack-3" aria-label="Suggestions">
    <div>
      <h2>Waiting for you</h2>
      <p class="muted">Drafted from what you typed. No worker gets one before you approve it.</p>
    </div>
    <div class="proposals">
      <FactProposal v-for="p in waiting" :key="p.id" :proposal="p" :project-name="nameOf(p.projectId)" />
    </div>
  </section>

  <ErrorNote :error="memory.error.value" />
  <section v-if="memory.data.value" class="panel stack-3">
    <header>
      <h2 class="grow">What it remembers</h2>
      <span class="muted">{{ facts.length }} of at most {{ max }}</span>
    </header>
    <ul v-if="facts.length > 0">
      <FactRow v-for="fact in facts" :key="fact.id" :fact="fact" />
    </ul>
    <p v-else class="empty">Nothing yet. Tell it what holds for all your projects, and every worker gets it.</p>
    <template v-if="may('approve')">
      <FactForm
        v-if="facts.length < max"
        v-model="typed"
        label="Something to remember"
        action="Remember"
        placeholder="I write British English"
        :busy="adding.busy.value"
        @save="add"
      />
      <p v-else class="muted">There is no room for more: every worker reads them all. Remove one, or put two in one.</p>
      <ErrorNote :error="adding.error.value" />
    </template>
    <p class="note">
      These go to the models that work for you, also those of a provider such as Anthropic or OpenAI. Don't put in a password, or
      anything that may not leave your computer. You can leave a project out of it, on its page.
    </p>
  </section>

  <section v-if="proposals.data.value" class="panel stack">
    <h2>Suggestions</h2>
    <label v-if="may('admin')" class="row">
      <input
        type="checkbox"
        :checked="proposals.data.value.enabled"
        :disabled="suggesting.busy.value"
        @change="suggest"
      />
      <span>Let the office suggest facts</span>
    </label>
    <p v-else>The office {{ proposals.data.value.enabled ? 'may suggest facts' : 'suggests no facts' }}.</p>
    <p class="muted">
      When a project is done, a model reads what you typed for it: answers, reasons to turn something down, and changes you asked
      for. Nothing that a worker, a file or a website said. You decide on each.
    </p>
    <ErrorNote :error="suggesting.error.value" />
  </section>
  <ErrorNote :error="proposals.error.value" />
</template>

<style scoped>
.proposals { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(420px, 100%), 1fr)); gap: var(--space-3); align-items: start; }
ul { list-style: none; margin: 0; padding: 0; }
p { margin: 0; }
</style>
