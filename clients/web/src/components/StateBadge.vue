<script setup lang="ts">
import type { StateLook } from '@/lib/states';

defineProps<{
  look: StateLook;
  /** The state's name, for its own styling (hired, terminated). */
  state?: string | undefined;
  solid?: boolean;
}>();
</script>

<template>
  <span
    class="badge"
    :class="[`tone-${look.tone}`, { pulse: look.pulse, solid }]"
    :data-state="state"
  >
    <span v-if="look.pulse" class="lamp" aria-hidden="true" />
    <component :is="look.icon" v-else aria-hidden="true" />
    {{ look.label }}
  </span>
</template>
