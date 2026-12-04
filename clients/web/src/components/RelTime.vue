<script setup lang="ts">
import { dateTime, now, timeAgo } from '@/lib/format';

defineProps<{ at: string }>();
</script>

<template>
  <time :datetime="at" :title="dateTime(at)">{{ timeAgo(at, now) }}</time>
</template>
