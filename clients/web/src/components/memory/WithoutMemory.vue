<script setup lang="ts">
/** In the forms for a new project or small job: leaves it out of the memory. */
const without = defineModel<boolean>({ required: true });
</script>

<template>
  <label class="row">
    <input v-model="without" type="checkbox" />
    <span>Don't use what the office remembers of me</span>
  </label>
</template>
