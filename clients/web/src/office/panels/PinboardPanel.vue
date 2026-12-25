<script setup lang="ts">
/** The pinboard: the staff asked for, to approve or reject. */
import { usePendingStaff } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import StaffRequestCard from '@/components/StaffRequestCard.vue';

const staff = usePendingStaff();
</script>

<template>
  <ErrorNote :error="staff.error.value" />
  <p v-if="staff.data.value?.length === 0" class="empty">No team asks for more staff now.</p>
  <StaffRequestCard v-for="request in staff.data.value ?? []" :key="request.id" :request="request" show-project />
</template>
