<script setup lang="ts">
/**
 * What to know of the chosen files before sending. Only there once a file was
 * chosen, so that a form without one asks the office nothing.
 */
import { useQuery } from '@tanstack/vue-query';
import { computed } from 'vue';
import { api, describeError } from '@/api/client';
import { holding, type SentWith, type Tray } from '@/lib/attachments';

const props = defineProps<{ tray: Tray; sent: SentWith }>();

const pictures = computed(() => props.tray.items.filter(item => item.image).length);
const failed = computed(() => props.tray.items.some(item => item.status === 'failed'));

const viewers = useQuery({
  queryKey: computed(() => ['upload-models', { ...props.sent }]),
  queryFn: ({ signal }) => {
    const { for: as, project, position, backend, model, to, intent } = props.sent;
    return api.getUploadsModels(
      {
        for: as,
        ...(project === undefined ? {} : { project }),
        ...(position ? { position } : {}),
        ...(backend && model ? { backend, model } : {}),
        ...(to === undefined ? {} : { to }),
        ...(intent === undefined ? {} : { intent }),
      },
      { signal }
    );
  },
});
const models = computed(() => viewers.data.value?.items ?? []);
const blind = computed(() => (pictures.value === 0 ? [] : models.value.filter(m => !m.sees)));
const names = (list: readonly { who: string; model: string }[]) => list.map(m => `${m.who} (${m.model})`).join(', ');
</script>

<template>
  <div class="before muted">
    <p v-if="models.length">Goes to: {{ names(models) }}.</p>
    <p v-if="viewers.error.value" class="warning" role="alert">{{ describeError(viewers.error.value) }}</p>
    <p v-if="blind.length" class="warning" role="alert">
      {{ names(blind) }} can't see images, so won't see {{ pictures === 1 ? 'the picture' : 'the pictures' }}.
    </p>
    <p v-if="pictures">Your photo keeps its size, the place is taken out, and models look at a smaller copy of a large one.</p>
    <p>Files are in no backup.</p>
    <p v-if="holding(tray)">
      {{ failed ? 'To send, try the failed file again or take it off.' : 'Sending waits until the files are in.' }}
    </p>
  </div>
</template>

<style scoped>
.before { display: grid; gap: 2px; font-size: 12px; overflow-wrap: anywhere; }
p { margin: 0; }
.warning { color: var(--warn-fg); }
</style>
