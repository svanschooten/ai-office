<script setup lang="ts">
/** A fact the office drafted from what the user typed: their words, and the text, which they may change. */
import type { MemoryProposal } from '@svanschooten/ai-office-contract';
import { Check, X } from '@lucide/vue';
import { ref } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import { useAction } from '@/lib/action';
import { asFact, FACT_LENGTH, fits } from '@/lib/memory';

const props = defineProps<{
  proposal: MemoryProposal;
  /** Unset when the project is gone. */
  projectName: string | undefined;
}>();
const { busy, error, run } = useAction();

const text = ref(props.proposal.text);
const stale = [keys.memory, keys.inbox];
const approve = () =>
  run(() => {
    const written = asFact(text.value);
    return api.postMemoryProposalsByIdApprove(props.proposal.id, written === props.proposal.text ? {} : { text: written });
  }, stale);
const reject = () => run(() => api.postMemoryProposalsByIdReject(props.proposal.id), stale);
</script>

<template>
  <article class="panel stack-3">
    <div class="stack">
      <span class="muted">
        You typed for
        <RouterLink v-if="projectName !== undefined" :to="`/projects/${proposal.projectId}`">{{ projectName }}</RouterLink>
        <template v-else>a project that is gone</template>, <RelTime :at="proposal.createdAt" />
      </span>
      <p class="quote said">{{ proposal.said }}</p>
    </div>
    <form v-if="may('approve')" class="stack-3" @submit.prevent="approve">
      <label class="field">
        <span class="label">To remember</span>
        <textarea v-model="text" class="textarea" rows="2" :maxlength="FACT_LENGTH" required />
        <span class="hint">Check that it is right: a model wrote it. Workers get exactly this text.</span>
      </label>
      <ErrorNote :error="error" />
      <div class="row">
        <button class="button ok" type="submit" :disabled="busy || !fits(text)"><Check aria-hidden="true" />Remember</button>
        <button class="button danger" type="button" :disabled="busy" @click="reject"><X aria-hidden="true" />Don't remember</button>
      </div>
    </form>
    <p v-else>{{ proposal.text }}</p>
  </article>
</template>

<style scoped>
.said { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 180px; overflow-y: auto; }
.textarea { min-height: 52px; }
.hint { font-size: 11px; }
</style>
