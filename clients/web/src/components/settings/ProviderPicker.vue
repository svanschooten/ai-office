<script setup lang="ts">
/** The first step of connecting a provider: which one. */
import type { Provider } from '@svanschooten/ai-office-contract';
import { PlugZap, Server } from '@lucide/vue';
import { computed } from 'vue';

const props = defineProps<{ providers: readonly Provider[] }>();
const chosen = defineModel<string | undefined>({ required: true });

const groups = computed(() =>
  [
    { kind: 'hosted', title: 'Hosted, with an API key' },
    { kind: 'local', title: 'On your machine or network' },
  ].map(g => ({ ...g, items: props.providers.filter(p => p.kind === g.kind) }))
);
</script>

<template>
  <div role="radiogroup" aria-label="Provider" class="stack-2">
    <template v-for="g in groups" :key="g.kind">
      <h3 v-if="g.items.length" class="label">{{ g.title }}</h3>
      <div class="providers">
        <label v-for="p in g.items" :key="p.id" class="panel provider" :class="{ on: chosen === p.id }">
          <input v-model="chosen" class="sr-only" type="radio" name="provider" :value="p.id" />
          <component :is="p.kind === 'local' ? Server : PlugZap" aria-hidden="true" />
          <div class="grow">
            <h4>{{ p.name }}</h4>
            <p class="muted small">{{ p.description }}</p>
            <p v-if="p.backends.length || p.env_set" class="muted small">
              <template v-if="p.backends.length">Set up as {{ p.backends.join(', ') }}. </template>
              <template v-if="p.env_set">{{ p.env }} is set on the daemon.</template>
            </p>
          </div>
        </label>
      </div>
    </template>
  </div>
</template>

<style scoped>
.providers { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: var(--space-2); }
.provider h4 { margin: 0; font-size: 14px; }
.provider { display: flex; gap: var(--space-2); align-items: flex-start; cursor: pointer; }
.provider svg { width: 18px; height: 18px; color: var(--accent-fg); flex: none; margin-top: 2px; }
.provider.on { border-color: var(--accent-fg); box-shadow: inset 0 0 0 1px var(--accent-fg); }
.provider:focus-within { outline: 2px solid var(--accent-fg); outline-offset: 2px; }
.small { font-size: 12px; }
</style>
