<script setup lang="ts">
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { computed } from 'vue';

const props = defineProps<{ source: string }>();

// Agents write this text: sanitized before it is shown
const html = computed(() =>
  DOMPurify.sanitize(marked.parse(props.source, { async: false, gfm: true }))
);
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -- sanitized above -->
  <div class="markdown" v-html="html" />
</template>
