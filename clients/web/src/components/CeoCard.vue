<script setup lang="ts">
import type { OfficeStatus } from '@ai-office/contract';
import { computed } from 'vue';
import { workerLook } from '@/lib/states';
import RoleBadge from './RoleBadge.vue';
import StateBadge from './StateBadge.vue';

const props = defineProps<{ ceo: OfficeStatus['ceo']; teams: number }>();

const look = computed(() => workerLook(props.ceo.status));
</script>

<template>
  <article class="panel worker ceo" :class="`tone-${look.tone}`">
    <div class="top">
      <div class="avatar tone-warn" aria-hidden="true">CEO</div>
      <div class="who">
        <b class="display">CEO</b>
        <div class="muted id">{{ ceo.name }}</div>
      </div>
      <StateBadge :look="look" :state="ceo.status" />
    </div>
    <div class="row">
      <RoleBadge role="ceo" />
      <span v-if="ceo.queueDepth" class="badge tone-muted" title="Messages in its queue">
        {{ ceo.queueDepth }} queued
      </span>
    </div>
    <dl class="facts">
      <dt>Teams</dt>
      <dd>{{ teams }}</dd>
      <dt>Model</dt>
      <dd class="mono">{{ ceo.backend }} / {{ ceo.model }}</dd>
      <template v-if="ceo.status === 'waiting'">
        <dt>Waiting for</dt>
        <dd>A free turn slot</dd>
      </template>
    </dl>
  </article>
</template>

<style scoped>
.worker { display: grid; gap: 10px; align-content: start; }
[data-style='cyber'] .worker { border-left: 3px solid var(--c-fill); }
.top { display: grid; grid-template-columns: 40px minmax(0, 1fr) auto; gap: 10px; align-items: center; }
.avatar {
  width: 40px; height: 40px; display: grid; place-items: center; border-radius: 50%;
  background: var(--c-fill); color: var(--c-on); font-family: var(--font-display); font-weight: 700;
  font-size: 11px; border: 1px solid var(--c-fg);
}
[data-style='retro'] .avatar { border-radius: var(--radius); }
.who b { font-size: 15px; display: block; }
.id { font-size: 11px; line-height: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.facts { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 10px; margin: 0; font-size: 12px; }
.facts dt { color: var(--text-muted); }
.facts dd { margin: 0; overflow-wrap: anywhere; }
</style>
