<script setup lang="ts">
/** The mail room: what the whole office writes, and what could not be delivered. */
import { Mails, MailOpen, MailX } from '@lucide/vue';
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui';
import { ref, watch } from 'vue';
import { MAIL_CAP, useMail } from '@/api/queries';
import ErrorNote from '@/components/ErrorNote.vue';
import { useBin } from '../bin';
import MailList from './MailList.vue';

const emit = defineEmits<{ open: [id: string] }>();

const all = useMail('all');
const open = useMail('open');
const { dead, fresh, empty } = useBin();
const tab = ref('all');
// Looking at them empties the bin, also of those that come while they are shown
watch([tab, () => dead.data.value], ([shown, messages]) => {
  if (shown === 'dead' && messages !== undefined) empty(messages);
});
</script>

<template>
  <TabsRoot v-model="tab">
    <TabsList class="tabs-list" aria-label="Mail">
      <TabsTrigger value="all" class="tab"><Mails aria-hidden="true" />All messages</TabsTrigger>
      <TabsTrigger value="open" class="tab"><MailOpen aria-hidden="true" />Open</TabsTrigger>
      <TabsTrigger value="dead" class="tab">
        <MailX aria-hidden="true" />Undeliverable
        <span v-if="fresh" class="badge tone-danger">{{ fresh }}</span>
      </TabsTrigger>
    </TabsList>
    <TabsContent value="all" class="tab-panel stack">
      <ErrorNote :error="all.error.value" />
      <p v-if="all.data.value?.length === MAIL_CAP" class="muted">The latest {{ MAIL_CAP }} messages.</p>
      <MailList v-if="all.data.value" :messages="all.data.value" empty="Nobody has written anything yet." @open="emit('open', $event)" />
    </TabsContent>
    <TabsContent value="open" class="tab-panel stack">
      <ErrorNote :error="open.error.value" />
      <p v-if="open.data.value?.length === MAIL_CAP" class="muted">The latest {{ MAIL_CAP }} messages.</p>
      <MailList v-if="open.data.value" :messages="open.data.value" empty="Nothing waits for anyone." @open="emit('open', $event)" />
    </TabsContent>
    <TabsContent value="dead" class="tab-panel stack">
      <ErrorNote :error="dead.error.value" />
      <p class="muted">The office gave up on these. They are not tried again: what they asked for has to be asked anew.</p>
      <MailList v-if="dead.data.value" :messages="dead.data.value" empty="Everything was delivered." />
    </TabsContent>
  </TabsRoot>
</template>
