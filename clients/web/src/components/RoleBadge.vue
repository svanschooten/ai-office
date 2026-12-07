<script setup lang="ts">
import { computed } from 'vue';
import { theme } from '@/lib/theme';
import { positionIcon, RETRO_PM_ICON, ROLE, type Role } from '@/lib/states';

const props = defineProps<{
  role: Role;
  /** A worker's position: its icon. */
  position?: string | undefined;
}>();

const look = computed(() => ROLE[props.role]);
const icon = computed(() => {
  if (props.role === 'worker' && props.position !== undefined) {
    return positionIcon(props.position);
  }
  if (props.role === 'project_manager' && theme.style === 'retro') {
    return RETRO_PM_ICON;
  }
  return look.value.icon;
});
</script>

<template>
  <span class="badge" :class="`tone-${look.tone}`">
    <component :is="icon" aria-hidden="true" />
    {{ role === 'worker' && position ? position : look.label }}
  </span>
</template>
