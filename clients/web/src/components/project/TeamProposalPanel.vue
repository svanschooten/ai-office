<script setup lang="ts">
import { useQueryClient } from '@tanstack/vue-query';
import { Check, User, Users } from '@lucide/vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import { useProposal } from '@/api/queries';
import { tokens, cost } from '@/lib/format';
import { useAction } from '@/lib/action';
import ActionDialog from '../ActionDialog.vue';
import ErrorNote from '../ErrorNote.vue';
import RoleBadge from '../RoleBadge.vue';

const props = defineProps<{ projectId: string }>();
const proposal = useProposal(() => props.projectId, true);
const { busy, error, run } = useAction();
const stale = [keys.project(props.projectId), keys.inbox, keys.snapshot];

const approve = () =>
  run(
    () =>
      api.postProjectsByIdTeamProposalApprove(
        props.projectId,
        {},
        { ifMatch: proposal.data.value?.etag }
      ),
    stale
  );

const reject = (reason: string) =>
  api.postProjectsByIdTeamProposalReject(
    props.projectId,
    reason === '' ? {} : { reason },
    { ifMatch: proposal.data.value?.etag }
  );

const client = useQueryClient();
async function toJob() {
  await api.postProjectsByIdToJob(props.projectId);
  for (const queryKey of [...stale, keys.projects]) void client.invalidateQueries({ queryKey: [...queryKey] });
}
</script>

<template>
  <section class="panel stack-3 decision">
    <header>
      <Users aria-hidden="true" class="icon" />
      <h2 class="grow">The CEO proposes a team</h2>
    </header>
    <ErrorNote :error="proposal.error.value" />
    <template v-if="proposal.data.value">
      <p v-if="proposal.data.value.proposal.smallJob" class="hint" role="note">
        <User aria-hidden="true" class="icon" />
        <span>
          <strong>One worker can do this, the CEO thinks.</strong>
          As a small job it is quicker and cheaper: there is no plan to approve, and nobody checks the work but you.
        </span>
      </p>
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>Role</th>
              <th>Position</th>
              <th>Model</th>
              <th>Why</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="slot in proposal.data.value.proposal.slots" :key="slot.slot_id">
              <td><RoleBadge :role="slot.role" :position="slot.template_id" /></td>
              <td class="mono">
                {{ slot.template_id }}
                <span
                  v-if="slot.network"
                  class="badge tone-warn"
                  :title="slot.network === 'own_network'
                    ? 'Once you allow it, code its workers run can reach the internet, your own network and, with bwrap, services on this machine'
                    : 'Code its workers run can reach the internet, but not your own network'"
                >{{ slot.network === 'own_network' ? 'asks for your own network' : 'opens the internet' }}</span>
              </td>
              <td class="mono">{{ slot.backend }} / {{ slot.model }}</td>
              <td>{{ slot.reason }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="proposal.data.value.proposal.budget" class="muted">
        Budget:
        <span v-if="proposal.data.value.proposal.budget.tokens" class="mono">
          {{ tokens(proposal.data.value.proposal.budget.tokens) }} tokens
        </span>
        <span v-if="proposal.data.value.proposal.budget.cost" class="mono">
          · {{ cost(proposal.data.value.proposal.budget.cost) }}
        </span>
      </p>
      <p class="muted">
        Changing the slots comes later; for now, use
        <code>ai-office approve team</code> to adjust before approving.
      </p>
      <ErrorNote :error="error" />
      <div v-if="may('approve')" class="row">
        <button class="button ok" type="button" :disabled="busy" @click="approve">
          <Check aria-hidden="true" />Approve team
        </button>
        <ActionDialog
          label="Reject"
          title="Reject the proposed team?"
          description="The CEO proposes another, taking your reason into account."
          variant="danger"
          reason="optional"
          :action="reject"
        />
        <ActionDialog
          label="Do it as a small job"
          title="Have one worker do it?"
          description="It starts at once, without this team or a plan. Nobody checks the work but you. If it turns out too large, you can make it a project again."
          confirm="Start"
          :variant="proposal.data.value.proposal.smallJob ? 'primary' : 'plain'"
          :action="toJob"
        >
          <template #icon><User aria-hidden="true" /></template>
        </ActionDialog>
      </div>
    </template>
  </section>
</template>

<style scoped>
.icon { width: 18px; height: 18px; color: var(--highlight-fg); }
.hint { display: flex; gap: var(--space-2); align-items: flex-start; }
.hint .icon { flex: none; margin-top: 2px; }
.decision { border-color: var(--highlight-fg); }
</style>
