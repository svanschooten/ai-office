<script setup lang="ts">
/** The CEO at its desk: how it is doing and what waits for it, and asking it something. */
import { IdCard, MessageSquare } from '@lucide/vue';
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import { computed } from 'vue';
import { useChat, useMail, useStatus } from '@/api/queries';
import CeoCard from '@/components/CeoCard.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import { chatOf, unread } from '@/lib/chat';
import ChatPanel from './ChatPanel.vue';
import MailList from './MailList.vue';

const status = useStatus();
const ceo = computed(() => status.data.value?.ceo);
const queue = useMail('ceo');
const chat = useChat('ceo');
const waiting = computed(() => (chat.data.value === undefined ? 0 : unread(chatOf(chat.data.value)).length));
</script>

<template>
  <ErrorNote :error="status.error.value" />
  <TabsRoot v-if="ceo" default-value="about">
    <TabsList class="tabs-list" aria-label="CEO">
      <TabsTrigger value="about" class="tab"><IdCard aria-hidden="true" />About</TabsTrigger>
      <TabsTrigger value="chat" class="tab">
        <MessageSquare aria-hidden="true" />Chat
        <span v-if="waiting" class="badge tone-highlight">{{ waiting }}<span class="sr-only"> in your inbox</span></span>
      </TabsTrigger>
    </TabsList>
    <TabsContent value="about" class="tab-panel stack-3">
      <CeoCard :ceo="ceo" :teams="status.data.value!.managedTeamsCount" />
      <section class="stack">
        <h3 class="label">In its queue</h3>
        <ErrorNote :error="queue.error.value" />
        <MailList v-if="queue.data.value" :messages="queue.data.value" empty="Nothing waits for the CEO." />
      </section>
    </TabsContent>
    <TabsContent value="chat" class="tab-panel"><ChatPanel :who="{ id: 'ceo', name: 'CEO', status: ceo.status }" /></TabsContent>
  </TabsRoot>
</template>
