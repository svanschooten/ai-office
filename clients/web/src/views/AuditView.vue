<script setup lang="ts">
import AuditLog from '@/components/AuditLog.vue';
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="grow">
        <h1>Audit</h1>
        <p class="sub">Every event the office recorded, newest first, each chained to the one before by its hash.</p>
      </div>
    </div>
    <AuditLog />
  </div>
</template>
