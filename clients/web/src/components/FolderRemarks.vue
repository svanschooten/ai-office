<script setup lang="ts">
/** What to know before a project gets a folder; `ai-office folder` says the same. */
import type { Folder } from '@svanschooten/ai-office-contract';
import { TriangleAlert } from '@lucide/vue';

defineProps<{ folder: Folder }>();
</script>

<template>
  <div v-if="folder.refused" class="note tone-warn">
    <TriangleAlert aria-hidden="true" />
    <span>No project can have this folder. {{ folder.refused }}</span>
  </div>
  <template v-else>
    <div v-if="folder.project" class="note tone-warn">
      <TriangleAlert aria-hidden="true" />
      <span>Project {{ folder.project.name ?? folder.project.id }} has this folder already.</span>
    </div>
    <div v-if="folder.caseInsensitive" class="note tone-warn">
      <TriangleAlert aria-hidden="true" />
      <span>
        This drive ignores case, so the sandbox can't protect <code>.env</code> and <code>.git</code> here. In WSL,
        choose a folder on the Linux side.
      </span>
    </div>
    <div v-if="!folder.git" class="note tone-warn">
      <TriangleAlert aria-hidden="true" />
      <span>
        Not a git repository. Run <code>git init</code> there before agents start, so that they can make none with
        hooks of their own.
      </span>
    </div>
  </template>
</template>

<style scoped>
.note { overflow-wrap: anywhere; }
</style>
