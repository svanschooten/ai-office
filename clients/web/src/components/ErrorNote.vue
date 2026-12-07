<script setup lang="ts">
import { CircleX } from '@lucide/vue';
import { describeError } from '@/api/client';

defineProps<{ error: unknown }>();
</script>

<template>
  <div v-if="error" class="note tone-danger" role="alert">
    <CircleX aria-hidden="true" />
    <span>{{ describeError(error) }}</span>
  </div>
</template>
