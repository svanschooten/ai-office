<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import BenchmarkResults from '@/components/benchmarks/BenchmarkResults.vue';
import { queryOf, viewOf, type View } from '@/lib/benchmarks';

const route = useRoute();
const router = useRouter();

/** In the address, so that a view can be linked and survives a reload. */
const view = computed<View>({
  get: () => viewOf(route.query),
  set: chosen => void router.replace({ query: queryOf(chosen) }),
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="grow">
        <h1>Benchmarks</h1>
        <p class="sub">How well a team does with one model, on the same tests: published results, and yours.</p>
      </div>
    </div>
    <BenchmarkResults v-model:view="view" />
  </div>
</template>
