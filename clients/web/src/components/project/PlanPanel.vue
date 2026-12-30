<script setup lang="ts">
import { Check, FileText } from '@lucide/vue';
import { useQueryClient } from '@tanstack/vue-query';
import { computed, ref, watch } from 'vue';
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
const client = useQueryClient();

/** The plan was written again while it waited: what was read may be gone. */
const changed = ref(false);
watch(plan.data, (now, before) => {
  // Another project's plan, seen before, is no change of this one
  if (now?.status !== 'awaiting_plan_approval' || before?.projectId !== now.projectId) changed.value = false;
  else if (before?.status === now.status && before.version !== now.version) changed.value = true;
});

/** Answer the plan shown here; if it is no longer that one, show the new one. */
async function answer(send: (plan: string | undefined) => Promise<unknown>) {
  try {
    await send(plan.data.value?.version);
  } catch (e) {
    void client.invalidateQueries({ queryKey: [...keys.project(props.projectId)] });
    throw e;
  }
}

const approve = () =>
  run(
    () =>
      answer(plan => api.postProjectsByIdApprovePlan(props.projectId, { plan }, { ifMatch: props.etag })),
    [keys.project(props.projectId), keys.inbox]
  );

const reject = (reason: string) =>
  answer(plan => api.postProjectsByIdRejectPlan(props.projectId, { reason, plan }, { ifMatch: props.etag }));
</script>

<template>
  <section class="panel stack-3" :class="{ decision: awaiting }">
    <header>
      <FileText aria-hidden="true" class="icon" />
      <h2 class="grow">{{ awaiting ? 'The team proposes a plan' : 'Plan' }}</h2>
    </header>
    <ErrorNote :error="plan.error.value" />
    <p v-if="changed && awaiting" class="note tone-warn" role="status">
      The plan has changed since you opened it. Read it again before you decide.
    </p>
    <p v-if="awaiting && plan.data.value?.empty" class="note tone-warn">
      The plan is empty, so there is nothing to approve. Reject it to have the project manager write it.
    </p>
    <MarkdownText v-else-if="text" :source="text" />
    <p v-else-if="plan.data.value" class="muted">There is no plan yet.</p>
    <slot />
    <template v-if="awaiting && may('approve')">
      <ErrorNote :error="error" />
      <div class="row">
        <button v-if="!plan.data.value?.empty" class="button ok" type="button" :disabled="busy || !plan.data.value" @click="approve">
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
