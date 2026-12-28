<script setup lang="ts">
import { FileCode2, HeartPulse, KeyRound, Server, SlidersHorizontal, Wrench } from '@lucide/vue';
import { may } from '@/api/client';

const tabs = [
  { to: '/settings/backends', label: 'Backends', icon: Server },
  { to: '/settings/templates', label: 'Templates', icon: FileCode2 },
  { to: '/settings/tools', label: 'Tools', icon: Wrench },
  { to: '/settings/office', label: 'Office', icon: SlidersHorizontal },
  { to: '/settings/access', label: 'Access', icon: KeyRound },
  { to: '/settings/health', label: 'Health', icon: HeartPulse },
];
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="grow">
        <h1>Settings</h1>
        <p class="sub">
          Backends, templates, tools, who may get in, and the office's settings and health. Settings are written to
          the files in <code>~/.ai-office</code> and apply without stopping work.
        </p>
      </div>
    </div>
    <p v-if="!may('admin')" class="note tone-warn">
      This session can't change settings: it needs a token with the admin scope.
    </p>
    <nav class="tabs-list" aria-label="Settings">
      <RouterLink
        v-for="tab in tabs"
        :key="tab.to"
        :to="tab.to"
        class="tab"
        active-class=""
        exact-active-class=""
        :data-state="$route.path.startsWith(tab.to) ? 'active' : 'inactive'"
      >
        <component :is="tab.icon" aria-hidden="true" />{{ tab.label }}
      </RouterLink>
    </nav>
    <RouterView />
  </div>
</template>

<style scoped>
.tab { text-decoration: none; }
</style>
