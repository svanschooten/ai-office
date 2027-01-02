<script setup lang="ts">
/** The photos and files that were sent to a project: to see, save and delete. */
import { Download, Eye, File as FileIcon, Image, Trash2 } from '@lucide/vue';
import type { Attachment } from '@svanschooten/ai-office-contract';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle,
} from 'reka-ui';
import { computed, reactive, ref, watch } from 'vue';
import { api, may } from '@/api/client';
import { keys } from '@/api/keys';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import { fetchSent, size, smallPicture } from '@/lib/attachments';

const props = defineProps<{ projectId: string }>();

const query = useQuery({
  queryKey: computed(() => keys.attachments(props.projectId)),
  queryFn: ({ signal }) => api.getProjectsByIdAttachments(props.projectId, { signal }),
});
const items = computed(() => query.data.value?.items ?? []);
const isImage = (file: Attachment) => file.type.startsWith('image/');

/** By id; the smaller copy where the office keeps one. */
const thumbs = reactive<Record<string, string | undefined>>({});
watch(
  items,
  list => {
    for (const file of list) {
      if (!isImage(file) || file.id in thumbs) continue;
      thumbs[file.id] = undefined;
      void fetchSent(props.projectId, file.id, true)
        .then(blob => smallPicture(blob))
        .then(picture => (thumbs[file.id] = picture))
        .catch(() => undefined);
    }
  },
  { immediate: true }
);

const opened = ref<Attachment>();
const picture = ref<string>();
const text = ref<string>();
const failed = ref<unknown>(null);

async function open(file: Attachment) {
  opened.value = file;
  picture.value = text.value = undefined;
  failed.value = null;
  try {
    const blob = await fetchSent(props.projectId, file.id, isImage(file));
    const found = isImage(file) ? await smallPicture(blob, 2000) : await blob.text();
    if (opened.value?.id !== file.id) return;
    if (!isImage(file)) text.value = found;
    else if (found !== undefined) picture.value = found;
    else failed.value = new Error("This browser can't show the picture. Save it to open it elsewhere.");
  } catch (error) {
    // Not of one that was closed since
    if (opened.value?.id === file.id) failed.value = error;
  }
}

/** The file as it was sent, into the downloads. */
async function save(file: Attachment) {
  failed.value = null;
  try {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await fetchSent(props.projectId, file.id));
    link.download = file.name;
    link.click();
    // Not at once: some browsers read it after the click
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  } catch (error) {
    failed.value = error;
  }
}

const client = useQueryClient();
async function remove(file: Attachment) {
  await api.deleteProjectsByIdAttachmentsByFileId(props.projectId, file.id);
  delete thumbs[file.id];
  await client.invalidateQueries({ queryKey: [...keys.attachments(props.projectId)] });
}
</script>

<template>
  <ErrorNote :error="query.error.value" />
  <section v-if="items.length" class="sent stack" aria-label="Photos and files you sent">
    <h3>Photos and files you sent</h3>
    <ErrorNote :error="opened === undefined ? failed : null" />
    <ul>
      <li v-for="file in items" :key="file.id">
        <img v-if="thumbs[file.id]" :src="thumbs[file.id]" alt="" class="thumb" />
        <span v-else class="thumb" aria-hidden="true"><Image v-if="isImage(file)" /><FileIcon v-else /></span>
        <div class="about">
          <b>{{ file.name }}</b>
          <span class="muted">{{ size(file.bytes) }} · <RelTime :at="file.createdAt" /></span>
        </div>
        <div class="row acts">
          <button type="button" class="button small" :aria-label="`Open ${file.name}`" @click="open(file)">
            <Eye aria-hidden="true" />Open
          </button>
          <button type="button" class="button small" :aria-label="`Save ${file.name}`" @click="save(file)">
            <Download aria-hidden="true" />Save
          </button>
          <ActionDialog
            v-if="may('approve')"
            label="Delete"
            :title="`Delete ${file.name}?`"
            description="It is deleted from the project's folder, and workers can't look at it any more. It is in no backup."
            variant="danger"
            small
            :action="() => remove(file)"
          >
            <template #icon><Trash2 aria-hidden="true" /></template>
          </ActionDialog>
        </div>
      </li>
    </ul>
    <p class="muted note">They are in no backup.</p>

    <DialogRoot :open="opened !== undefined" @update:open="value => value || (opened = undefined)">
      <DialogPortal>
        <DialogOverlay class="overlay" />
        <DialogContent class="dialog viewer">
          <DialogTitle as="h2">{{ opened?.name }}</DialogTitle>
          <div class="dialog-body stack">
            <DialogDescription class="sr-only">A file you sent</DialogDescription>
            <ErrorNote :error="failed" />
            <img v-if="picture" :src="picture" :alt="opened?.name" class="full" />
            <!-- Text only: never read as a page -->
            <pre v-else-if="text !== undefined" tabindex="0">{{ text }}</pre>
            <p v-else-if="!failed" class="muted">Loading…</p>
            <div class="actions"><DialogClose class="button" type="button">Close</DialogClose></div>
          </div>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>
  </section>
</template>

<style scoped>
h3 { margin: 0; font-size: 13px; }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
li {
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: 6px;
  border: 1px solid var(--border); border-radius: var(--radius);
}
.thumb { width: 48px; height: 48px; flex: none; object-fit: cover; border-radius: var(--radius); display: grid; place-items: center; color: var(--text-muted); }
.thumb svg { width: 22px; height: 22px; }
.about { flex: 1 1 120px; min-width: 0; display: grid; font-size: 12px; overflow-wrap: anywhere; }
.acts { gap: 6px; }
.note { margin: 0; font-size: 12px; }
.full { max-width: 100%; max-height: 65vh; justify-self: center; }
pre { margin: 0; max-height: 65vh; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; }
@media (pointer: coarse) { .acts :deep(.button) { min-height: 44px; } }
</style>
