<script setup lang="ts">
/**
 * Chooses photos and files to send with a form, and says before sending who
 * gets them. Put it in the form: a file dropped or a picture pasted anywhere
 * in that form is taken too.
 */
import { Camera, File as FileIcon, Image, Paperclip, RotateCw, X } from '@lucide/vue';
import { useQuery } from '@tanstack/vue-query';
import { computed, onBeforeUnmount, onMounted, ref, useId } from 'vue';
import { api } from '@/api/client';
import { addFiles, holding, size, takeOff, upload, type Chosen, type SentWith, type Tray } from '@/lib/attachments';

const props = defineProps<{ tray: Tray; sent: SentWith; /** While the form is sending. */ disabled?: boolean }>();

/** A finger, not a mouse: there is a camera to open. */
const touch = window.matchMedia?.('(pointer: coarse)').matches === true;
const camera = ref<HTMLInputElement>();
const photos = ref<HTMLInputElement>();
const files = ref<HTMLInputElement>();
const label = useId();

const add = (chosen: Iterable<File>) => {
  if (!props.disabled) addFiles(props.tray, chosen, props.sent);
};
function picked(event: Event) {
  const input = event.target as HTMLInputElement;
  add([...(input.files ?? [])]);
  // So that the same file can be chosen again after it was taken off
  input.value = '';
}

const root = ref<HTMLElement>();
const dragging = ref(false);
const carries = (event: DragEvent) => event.dataTransfer?.types.includes('Files') === true;
function over(event: DragEvent) {
  if (!carries(event)) return;
  // Without this the browser opens the file in place of the page
  event.preventDefault();
  dragging.value = true;
}
function leave(event: DragEvent) {
  if (!form?.contains(event.relatedTarget as Node | null)) dragging.value = false;
}
function drop(event: DragEvent) {
  dragging.value = false;
  if (!carries(event)) return;
  event.preventDefault();
  add([...(event.dataTransfer?.files ?? [])]);
}
function paste(event: ClipboardEvent) {
  const pictures = [...(event.clipboardData?.files ?? [])].filter(f => f.type.startsWith('image/'));
  if (pictures.length === 0) return;
  event.preventDefault();
  add(pictures);
}
let form: HTMLElement | null | undefined;
const heard = { dragover: over, dragleave: leave, drop, paste } as const;
onMounted(() => {
  form = root.value?.closest('form') ?? root.value?.parentElement;
  for (const [name, hear] of Object.entries(heard)) form?.addEventListener(name, hear as (event: Event) => void);
});
onBeforeUnmount(() => {
  for (const [name, hear] of Object.entries(heard)) form?.removeEventListener(name, hear as (event: Event) => void);
});

const items = computed(() => props.tray.items);
const pictures = computed(() => items.value.filter(item => item.image).length);

const viewers = useQuery({
  queryKey: computed(() => ['upload-models', { ...props.sent }]),
  queryFn: ({ signal }) => {
    const { for: as, project, position, backend, model } = props.sent;
    return api.getUploadsModels(
      {
        for: as,
        ...(project === undefined ? {} : { project }),
        ...(position ? { position } : {}),
        ...(backend && model ? { backend, model } : {}),
      },
      { signal }
    );
  },
  enabled: computed(() => items.value.length > 0),
});
const models = computed(() => viewers.data.value?.items ?? []);
const blind = computed(() => (pictures.value === 0 ? [] : models.value.filter(m => !m.sees)));
const names = (list: readonly { who: string; model: string }[]) => list.map(m => `${m.who} (${m.model})`).join(', ');

const state = (item: Chosen) =>
  item.status === 'uploading' ? `Uploading, ${Math.round(item.progress * 100)}%` : item.status === 'failed' ? 'Not sent' : 'Ready';
/** Said aloud as files come and go. */
const summary = computed(() => {
  const ready = items.value.filter(item => item.status === 'done').length;
  return items.value.length === 0 ? '' : `${ready} of ${items.value.length} ${items.value.length === 1 ? 'file' : 'files'} ready to send`;
});
</script>

<template>
  <div ref="root" class="attach" :class="{ dragging }" role="group" :aria-labelledby="label">
    <span :id="label" class="sr-only">Photos and files</span>
    <div class="row pick">
      <button v-if="touch" type="button" class="button small" :disabled="disabled" @click="camera?.click()">
        <Camera aria-hidden="true" />Camera
      </button>
      <button type="button" class="button small" :disabled="disabled" @click="photos?.click()">
        <Image aria-hidden="true" />Photos
      </button>
      <button type="button" class="button small" :disabled="disabled" @click="files?.click()">
        <Paperclip aria-hidden="true" />Files
      </button>
      <span v-if="!touch" class="muted hint">or drop or paste them here</span>
    </div>
    <input ref="camera" type="file" accept="image/*" capture="environment" hidden data-pick="camera" @change="picked" />
    <input ref="photos" type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden data-pick="photos" @change="picked" />
    <input ref="files" type="file" multiple hidden data-pick="files" @change="picked" />

    <ul v-if="items.length" class="chosen">
      <li v-for="item in items" :key="item.key">
        <img v-if="item.thumb" :src="item.thumb" alt="" class="thumb" />
        <span v-else class="thumb" aria-hidden="true"><Image v-if="item.image" /><FileIcon v-else /></span>
        <div class="about">
          <b>{{ item.name }}</b>
          <span class="muted">{{ size(item.file.size) }} · {{ state(item) }}</span>
          <progress v-if="item.status === 'uploading'" :value="item.progress" max="1" :aria-label="`Uploading ${item.name}`" />
          <p v-if="item.error" class="problem" role="alert">{{ item.name }} {{ item.error }}</p>
          <p v-for="warning in item.warnings" :key="warning" class="warning">{{ warning }}</p>
        </div>
        <button v-if="item.status === 'failed' && item.retry" type="button" class="button small" :disabled="disabled" @click="upload(tray, item, sent)">
          <RotateCw aria-hidden="true" />Try again<span class="sr-only"> {{ item.name }}</span>
        </button>
        <button type="button" class="button ghost small off" :disabled="disabled" :aria-label="`Remove ${item.name}`" @click="takeOff(tray, item)">
          <X aria-hidden="true" />
        </button>
      </li>
    </ul>

    <p class="sr-only" role="status">{{ summary }}</p>
    <p v-if="tray.note" class="warning" role="alert">{{ tray.note }}</p>
    <div v-if="items.length" class="before muted">
      <p v-if="models.length">Goes to: {{ names(models) }}.</p>
      <p v-if="blind.length" class="warning" role="alert">
        {{ names(blind) }} can't see images, so won't see {{ pictures === 1 ? 'the picture' : 'the pictures' }}.
      </p>
      <p v-if="pictures">Your photo keeps its size, the place is taken out, models look at a smaller copy.</p>
      <p>Files are in no backup.</p>
      <p v-if="holding(tray)">
        {{ items.some(i => i.status === 'failed') ? 'To send, try the failed file again or take it off.' : 'Sending waits until the files are in.' }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.attach { display: grid; gap: var(--space-2); min-width: 0; border: 1px dashed transparent; border-radius: var(--radius); }
.attach.dragging { border-color: var(--accent-fg); }
.hint { font-size: 12px; }
.chosen { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
li {
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: 6px;
  border: 1px solid var(--border); border-radius: var(--radius);
}
.thumb { width: 48px; height: 48px; flex: none; object-fit: cover; border-radius: var(--radius); display: grid; place-items: center; color: var(--text-muted); }
.thumb svg { width: 22px; height: 22px; }
.about { flex: 1 1 140px; min-width: 0; display: grid; font-size: 12px; overflow-wrap: anywhere; }
.about progress { width: 100%; }
p { margin: 0; }
.before { display: grid; gap: 2px; font-size: 12px; overflow-wrap: anywhere; }
.problem { color: var(--danger-fg); }
.warning { color: var(--warn-fg); font-size: 12px; }
.off svg { width: 16px; height: 16px; }
@media (pointer: coarse) { .button { min-height: 44px; } .off { min-width: 44px; } }
</style>
