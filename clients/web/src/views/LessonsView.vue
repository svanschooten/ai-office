<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import LessonBook from '@/components/lessons/LessonBook.vue';

const route = useRoute();
const router = useRouter();

/** In the address, so it can be linked to. */
const project = computed({
  get: () => (typeof route.query['project'] === 'string' ? route.query['project'] : ''),
  set: id => void router.replace({ query: id === '' ? {} : { project: id } }),
});
</script>

<template>
  <div class="page">
    <LessonBook v-model:project="project">
      <h1>Lessons</h1>
      <p class="sub">What earlier reviews taught. Workers get the lessons for their position with each task.</p>
    </LessonBook>
  </div>
</template>
