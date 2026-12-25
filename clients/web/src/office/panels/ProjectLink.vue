<script setup lang="ts">
/** From the building to a project's page. */
import { ArrowRight } from '@lucide/vue';

defineProps<{ id: string }>();
</script>

<template>
  <RouterLink :to="`/projects/${id}`" class="button small">Project page<ArrowRight aria-hidden="true" /></RouterLink>
</template>
