<script setup lang="ts">
/** Where the time, the money and the failures of one test were, by position. */
import type { BenchmarkPosition } from '@svanschooten/ai-office-contract';
import { duration } from '@/lib/benchmarks';
import { cost, tokens } from '@/lib/format';

defineProps<{
  positions: readonly BenchmarkPosition[];
  /** The model of the whole result: a position that had another says so. */
  model: string;
}>();

/** The tools that failed most, for people. */
const failures = (own: BenchmarkPosition) =>
  own.failedTools
    .slice(0, 3)
    .map(({ tool, total, failed }) => `${tool} ${failed}/${total}`)
    .join(', ');
</script>

<template>
  <div class="positions">
    <h4>By position</h4>
    <p class="muted">
      Time, tokens and cost are of one round, the rest of all rounds together. This is no grade: the checks judge what
      the team made, not who made it.
    </p>
    <table class="table" aria-label="By position">
      <thead>
        <tr>
          <th>Position</th>
          <th class="num">Turns</th>
          <th class="num">Cut short</th>
          <th class="num">Model time</th>
          <th class="num">Tokens in</th>
          <th class="num">Tokens out</th>
          <th class="num">Cost</th>
          <th class="num">Tasks done</th>
          <th class="num">Sent back</th>
          <th class="num">Blocked</th>
          <th>Tool calls that failed</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="own in positions" :key="own.position">
          <td>
            {{ own.position }}
            <span v-if="own.model && own.model !== model" class="mono">{{ own.model }}</span>
            <span v-if="own.template === 'changed'" class="badge">Changed template</span>
            <span v-for="change in own.changes" :key="change" class="badge">Own {{ change }}</span>
          </td>
          <td class="num">{{ own.turns }}</td>
          <td class="num">{{ own.turnsCutShort }}</td>
          <td class="num">{{ duration(own.modelSeconds) }}</td>
          <td class="num">{{ tokens(own.inputTokens) }}</td>
          <td class="num">{{ tokens(own.outputTokens) }}</td>
          <td class="num">{{ cost(own.cost) }}</td>
          <td class="num">{{ own.tasksDone }}</td>
          <td class="num">{{ own.tasksSentBack }}</td>
          <td class="num">{{ own.tasksBlocked }}</td>
          <td>{{ own.toolCallsFailed }}/{{ own.toolCalls }}<template v-if="failures(own)">: {{ failures(own) }}</template></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
