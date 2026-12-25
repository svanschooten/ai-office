<script setup lang="ts">
import BenchmarkResults from '@/components/benchmarks/BenchmarkResults.vue';
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="grow">
        <h1>Benchmarks</h1>
        <p class="sub">How well a team does with one model, on the same six tests: published results, and yours.</p>
      </div>
    </div>
    <BenchmarkResults />
  </div>
</template>
