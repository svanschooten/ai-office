<script setup lang="ts">
/** What each result did in one test; a row opens to what went wrong and what it wrote. */
import { ChevronDown, ChevronRight } from '@lucide/vue';
import { ref } from 'vue';
import BenchmarkPositions from './BenchmarkPositions.vue';
import { duration, modelsOf, ranOn, type Row } from '@/lib/benchmarks';
import { cost, tokens } from '@/lib/format';

const props = defineProps<{ name: string; rows: readonly Row[] }>();

/** The base run of a swap, in the same test. */
const baseOf = ({ swap }: Row['result']) =>
  swap && props.rows.find(row => row.result.id === swap.against && row.test.positions.length > 0);

const opened = ref<ReadonlySet<string>>(new Set());
function toggle(id: string) {
  const now = new Set(opened.value);
  if (!now.delete(id)) now.add(id);
  opened.value = now;
}
</script>

<template>
  <div class="table-wrap">
    <table class="table" :aria-label="name">
      <thead>
        <tr>
          <th>Model</th>
          <th>Ran on</th>
          <th class="num">Completed</th>
          <th class="num">Checks</th>
          <th class="num">Time</th>
          <th class="num">Tokens in</th>
          <th class="num">Tokens out</th>
          <th class="num">Tokens/s</th>
          <th class="num">Cost</th>
        </tr>
      </thead>
      <tbody>
        <template v-for="{ result, test } in rows" :key="result.id">
          <tr>
            <td>
              <button
                class="button ghost small open"
                type="button"
                :aria-expanded="opened.has(result.id)"
                @click="toggle(result.id)"
              >
                <component :is="opened.has(result.id) ? ChevronDown : ChevronRight" aria-hidden="true" />
                <span class="mono">{{ modelsOf(result) }}</span>
              </button>
              <span v-if="result.source === 'own'" class="badge tone-accent">Yours</span>
            </td>
            <td>{{ ranOn(result) }}</td>
            <td class="num">{{ test.completed }}/{{ test.rounds }}</td>
            <td class="num">{{ test.checksPassed }}/{{ test.checksTotal }}</td>
            <td class="num">{{ duration(test.seconds) }}</td>
            <td class="num">{{ tokens(test.inputTokens) }}</td>
            <td class="num">{{ tokens(test.outputTokens) }}</td>
            <td class="num">{{ test.tokensPerSecond?.toFixed(0) ?? '–' }}</td>
            <td class="num">{{ cost(test.cost) }}</td>
          </tr>
          <tr v-if="opened.has(result.id)">
            <td colspan="9">
              <div class="stack more">
                <p>
                  {{ test.rounds }} {{ test.rounds === 1 ? 'round' : 'rounds' }}, on
                  {{ new Date(result.startedAt).toLocaleDateString() }}, with AI.Office
                  {{ result.officeVersion }}<template v-if="result.by">, by {{ result.by }}</template>.
                  {{ test.toolCallsFailed }} of {{ test.toolCalls }} tool calls failed<template
                    v-if="test.sentBack !== undefined"
                  >, and work was sent back {{ test.sentBack }} {{ test.sentBack === 1 ? 'time' : 'times' }}</template
                  >.<template v-if="test.cachedTokens"> {{ tokens(test.cachedTokens) }} of the tokens in came from the cache.</template>
                </p>
                <template v-if="result.swap">
                  <p v-if="baseOf(result)">
                    A swap: the {{ result.swap.position }} had another model than in the base run, in the same team. The
                    base run passed {{ baseOf(result)!.test.checksPassed }} of {{ baseOf(result)!.test.checksTotal }}
                    checks and completed {{ baseOf(result)!.test.completed }} of {{ baseOf(result)!.test.rounds }}, in
                    {{ duration(baseOf(result)!.test.seconds) }}<template v-if="baseOf(result)!.test.cost !== undefined">
                    and for {{ cost(baseOf(result)!.test.cost) }}</template> a round. Over a few rounds, a difference is a
                    hint and no more.
                  </p>
                  <p v-else>
                    A swap: the {{ result.swap.position }} had another model than in its base run
                    <code>{{ result.swap.against }}</code>, which is not here.
                  </p>
                </template>
                <p v-if="result.note" class="muted">{{ result.note }}</p>
                <div v-if="test.failedChecks.length">
                  <h4>Checks that didn't pass</h4>
                  <ul>
                    <li v-for="check in test.failedChecks" :key="check.name">
                      {{ check.name }}<template v-if="test.rounds > 1"> ({{ check.times }}×)</template>
                    </li>
                  </ul>
                </div>
                <BenchmarkPositions v-if="test.positions.length" :positions="test.positions" :model="result.model" />
                <blockquote v-for="(text, i) in test.texts" :key="i">{{ text }}</blockquote>
              </div>
            </td>
          </tr>
        </template>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.table { min-width: 780px; }
.open { padding-left: 0; text-align: left; color: var(--text); }
.table td { vertical-align: middle; }
.table td.num { white-space: nowrap; }
.more { padding: var(--space-2) var(--space-2) var(--space-3) 20px; }
.more > :not(.positions) { max-width: 80ch; }
.more ul { margin: 0; padding-left: 18px; }
blockquote { margin: 0; padding-left: var(--space-3); border-left: 3px solid var(--accent-fill); white-space: pre-line; }
</style>
