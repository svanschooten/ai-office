<script setup lang="ts">
/** The mail room: what the whole office writes, and what could not be delivered. */
import { Mails, MailX } from '@lucide/vue';
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import { MAIL_CAP, useMail } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import MailList from './MailList.vue';

const all = useMail('all');
const dead = useMail('dead');
</script>

<template>
  <TabsRoot default-value="all">
    <TabsList class="tabs-list" aria-label="Mail">
      <TabsTrigger value="all" class="tab"><Mails aria-hidden="true" />All messages</TabsTrigger>
      <TabsTrigger value="dead" class="tab">
        <MailX aria-hidden="true" />Undeliverable
        <span v-if="dead.data.value?.length" class="badge tone-danger">{{ dead.data.value.length }}</span>
      </TabsTrigger>
    </TabsList>
    <TabsContent value="all" class="tab-panel stack">
      <ErrorNote :error="all.error.value" />
      <p v-if="all.data.value?.length === MAIL_CAP" class="muted">The latest {{ MAIL_CAP }} messages.</p>
      <MailList v-if="all.data.value" :messages="all.data.value" empty="Nobody has written anything yet." />
    </TabsContent>
    <TabsContent value="dead" class="tab-panel stack">
      <ErrorNote :error="dead.error.value" />
      <p class="muted">The office gave up on these. They are not tried again: what they asked for has to be asked anew.</p>
      <MailList v-if="dead.data.value" :messages="dead.data.value" empty="Everything was delivered." />
    </TabsContent>
  </TabsRoot>
</template>
