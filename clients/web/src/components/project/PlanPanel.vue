<script setup lang="ts">
import { Check, FileText } from '@lucide/vue';
import { computed } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { usePlan } from '@/api/queries';
import { useAction } from '@/lib/action';
import ActionDialog from '../ActionDialog.vue';
import ErrorNote from '../ErrorNote.vue';
import MarkdownText from '../MarkdownText.vue';

const props = defineProps<{
  projectId: string;
  /** Whether the plan waits for an answer. */
  awaiting: boolean;
  /** The project's version, which an answer applies to. */
  etag: string | undefined;
}>();

const plan = usePlan(() => props.projectId, true);
const text = computed(() => plan.data.value?.plan ?? '');
const { busy, error, run } = useAction();

const approve = () =>
  run(
    () =>
      api.postProjectsByIdApprovePlan(props.projectId, {}, { ifMatch: props.etag }),
    [keys.project(props.projectId), keys.inbox]
  );

const reject = (reason: string) =>
  api.postProjectsByIdRejectPlan(
    props.projectId,
    { reason },
    { ifMatch: props.etag }
  );
</script>

<template>
  <section class="panel stack-3" :class="{ decision: awaiting }">
    <header>
      <FileText aria-hidden="true" class="icon" />
      <h2 class="grow">{{ awaiting ? 'The team proposes a plan' : 'Plan' }}</h2>
    </header>
    <ErrorNote :error="plan.error.value" />
    <MarkdownText v-if="text" :source="text" />
    <p v-else-if="plan.data.value" class="muted">There is no plan yet.</p>
    <template v-if="awaiting && may('approve')">
      <ErrorNote :error="error" />
      <div class="row">
        <button class="button ok" type="button" :disabled="busy" @click="approve">
          <Check aria-hidden="true" />Approve plan
        </button>
        <ActionDialog
          label="Reject"
          title="Reject the plan?"
          description="The team plans again. Say what should change."
          variant="danger"
          reason="required"
          :action="reject"
        />
      </div>
    </template>
  </section>
</template>

<style scoped>
.icon { width: 18px; height: 18px; color: var(--accent-fg); }
.decision { border-color: var(--highlight-fg); }
.decision .icon { color: var(--highlight-fg); }
</style>
