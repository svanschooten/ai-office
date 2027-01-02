<script setup lang="ts">
/** The first tab of a project: what waits for the user, its brief and questions, and what it used. */
import type { Project } from '@svanschooten/ai-office-contract';
import { usePendingStaff, useUsage } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import MarkdownText from '@/components/MarkdownText.vue';
import ProjectOutside from '@/components/outside/ProjectOutside.vue';
import ProjectTextRule from '@/components/outside/ProjectTextRule.vue';
import RelTime from '@/components/RelTime.vue';
import SpendMeters from '@/components/SpendMeters.vue';
import SentFiles from '@/components/files/SentFiles.vue';
import StaffRequestCard from '@/components/StaffRequestCard.vue';
import ProjectMemory from '@/components/memory/ProjectMemory.vue';
import HiddenFiles from '@/components/project/HiddenFiles.vue';
import BudgetForm from '@/components/project/BudgetForm.vue';
import JobHelp from '@/components/project/JobHelp.vue';
import ConnectionCallCard from '@/components/connections/ConnectionCallCard.vue';
import PlanPanel from '@/components/project/PlanPanel.vue';
import ProjectCheckpoints from '@/components/project/ProjectCheckpoints.vue';
import ProjectResult from '@/components/project/ProjectResult.vue';
import ProjectQuestions from '@/components/project/ProjectQuestions.vue';
import TeamProposalPanel from '@/components/project/TeamProposalPanel.vue';
import { useCallCards } from '@/lib/connection-calls';
import { cost, tokens } from '@/lib/format';
import { PLANNED } from '@/lib/states';
import { nameIn, type Teammate } from '@/lib/team';

const props = defineProps<{
  project: Project;
  /** Which version of the project this is, to approve the plan as it is shown. */
  etag: string | undefined;
  /** Everyone who worked on it, also who left. */
  team: readonly Teammate[];
}>();

const staff = usePendingStaff(() => props.project.id);
const usage = useUsage(() => props.project.id);
const calls = useCallCards(call => call.projectId === props.project.id);
const nameOf = (worker: string) => nameIn(props.team, worker);
</script>

<template>
  <div class="two-col">
    <div class="stack-3">
      <section v-if="project.status === 'completed'" class="panel stack">
        <h2>Result</h2>
        <ProjectResult :project="project" />
      </section>
      <JobHelp v-if="project.kind === 'job'" class="panel" :project="project" stopped />
      <TeamProposalPanel v-if="project.status === 'proposed'" :project-id="project.id" />
      <StaffRequestCard v-for="request in staff.data.value ?? []" :key="request.id" :request="request" />
      <ConnectionCallCard v-for="id in calls.ids.value" :id="id" :key="id" hideable @hide="calls.hide(id)" />
      <ProjectCheckpoints v-if="project.kind !== 'job' && project.status !== 'awaiting_plan_approval'" :project="project" />
      <PlanPanel
        v-if="project.kind !== 'job' && PLANNED.includes(project.status)"
        :project-id="project.id"
        :awaiting="project.status === 'awaiting_plan_approval'"
        :etag="etag"
      >
        <ProjectCheckpoints v-if="project.status === 'awaiting_plan_approval'" inside :project="project" />
      </PlanPanel>
      <section class="panel stack">
        <h2>{{ project.kind === 'job' ? 'What to do' : 'Brief' }}</h2>
        <MarkdownText :source="project.description" />
        <MarkdownText v-if="project.details" :source="project.details" />
        <SentFiles :key="project.id" :project-id="project.id" />
      </section>
      <ProjectQuestions v-if="project.kind !== 'job'" :project="project" />
    </div>
    <aside class="stack-3">
      <section class="panel stack">
        <h2>Facts</h2>
        <dl class="fact-list wide">
          <dt>Created</dt><dd><RelTime :at="project.createdAt" /></dd>
          <dt>Updated</dt><dd><RelTime :at="project.updatedAt" /></dd>
          <dt>Workers</dt><dd class="mono">{{ team.length }}</dd>
        </dl>
        <ProjectMemory :project="project" />
        <ProjectTextRule :key="project.id" :project="project" />
        <HiddenFiles :key="`hidden-${project.id}`" :project-id="project.id" />
      </section>
      <section v-if="project.status !== 'archived'" class="panel stack">
        <h2>From outside</h2>
        <ProjectOutside :project="project" />
      </section>
      <section class="panel stack">
        <h2>Spend</h2>
        <dl v-if="usage.data.value" class="fact-list wide">
          <dt>Tokens in</dt><dd class="mono">{{ tokens(usage.data.value.totals.inputTokens) }}</dd>
          <dt>Tokens out</dt><dd class="mono">{{ tokens(usage.data.value.totals.outputTokens) }}</dd>
          <dt>Cost</dt><dd class="mono">{{ cost(usage.data.value.totals.cost) }}</dd>
        </dl>
        <SpendMeters v-if="usage.data.value?.budget" :spent="usage.data.value.budget.spent" :name-of="nameOf" />
        <BudgetForm :project="project" :limit="usage.data.value?.budget?.limit" :spent="usage.data.value?.budget?.spent" />
        <ErrorNote :error="usage.error.value" />
      </section>
    </aside>
  </div>
</template>
