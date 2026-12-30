<script setup lang="ts">
/**
 * Sign in with Google, one step at a time: make a client of your own, paste
 * it, choose what it may do, and sign in. The secret is sent once and then
 * forgotten here, also when sending it went wrong.
 */
import type { ConnectionService, McpConnection, SignIn } from '@svanschooten/ai-office-contract';
import { ExternalLink } from '@lucide/vue';
import { useQueryClient } from '@tanstack/vue-query';
import { computed, onBeforeUnmount, ref } from 'vue';
import { api } from '@/api/client';
import { keys } from '@/api/keys';
import ErrorNote from '@/components/ErrorNote.vue';

const props = defineProps<{ service: ConnectionService; connection?: McpConnection | undefined }>();
/** `signing`: from now on the connection can appear, as the one being added here. */
const emit = defineEmits<{ signing: []; added: [id: string] }>();

const ID_END = '.apps.googleusercontent.com';
const POLL_MS = 2000;

const WORDS: Record<string, { read: string; send: string }> = {
  gmail: {
    read: 'Workers can search and read your mail. They can\'t send, change or delete anything.',
    send: 'They can also write drafts and send mail.',
  },
  'google-calendar': {
    read: 'Workers can see your calendars, your appointments and when you are busy. They can\'t change anything.',
    send: 'They can also add, change and delete appointments.',
  },
};

const queries = useQueryClient();
const name = computed(() => props.connection?.id ?? props.service.id);
const words = computed(() => WORDS[props.service.id]!);

/** The office has the client, so there is nothing to make or paste. */
const hasClient = ref(props.connection !== undefined || props.service.client_set === true);
const another = ref(false);
const step = ref(hasClient.value ? 3 : 1);
const clientId = ref('');
const secret = ref('');
const sending = ref(props.connection?.sending === true);
const busy = ref(false);
const error = ref<unknown>(null);
const address = ref('');
const pasted = ref('');
const sign = ref<SignIn | undefined>(undefined);

/** Google sends the browser to this computer: elsewhere that page can't load. */
const away =
  !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || /Android|iPhone|iPad|Mobi/i.test(navigator.userAgent);

const id = computed(() => clientId.value.trim());
const key = computed(() => secret.value.trim());
const swapped = computed(() => !id.value.endsWith(ID_END) && key.value.endsWith(ID_END));
const complete = computed(() => id.value.endsWith(ID_END) && key.value !== '' && !key.value.endsWith(ID_END));
function swap() {
  [clientId.value, secret.value] = [secret.value, clientId.value];
}
const needsPaste = computed(() => !hasClient.value || another.value);

function newClient() {
  another.value = true;
  stop();
  error.value = null;
  step.value = 1;
}

let timer: ReturnType<typeof setTimeout> | undefined;
/** Which wait is wanted: an answer to an older one is dropped. */
let round = 0;
function stop() {
  round += 1;
  clearTimeout(timer);
}
onBeforeUnmount(stop);

async function took(next: SignIn) {
  sign.value = next;
  if (next.state === 'waiting') return;
  stop();
  if (next.state !== 'done') return;
  await Promise.all(
    [keys.connections, keys.inbox, keys.connectionServices].map(queryKey => queries.invalidateQueries({ queryKey: [...queryKey] }))
  );
  step.value = 5;
  if (next.missing === undefined) emit('added', name.value);
}

function poll(mine: number) {
  timer = setTimeout(async () => {
    try {
      const next = await api.getConnectionsSignInById(name.value);
      if (mine !== round) return;
      await took(next);
    } catch (e) {
      if (mine !== round) return;
      error.value = e;
    }
    if (mine === round) poll(mine);
  }, POLL_MS);
}

async function prepare() {
  if (busy.value) return;
  busy.value = true;
  error.value = null;
  stop();
  const client = needsPaste.value ? { client_id: id.value, client_secret: key.value } : {};
  secret.value = '';
  try {
    const started = await api.postConnectionsSignIn({
      id: name.value,
      ...(props.connection ? {} : { service: props.service.id }),
      sending: sending.value,
      ...client,
    });
    address.value = started.address;
    sign.value = undefined;
    pasted.value = '';
    hasClient.value = true;
    another.value = false;
    clientId.value = '';
    step.value = 4;
    emit('signing');
    poll(round);
  } catch (e) {
    error.value = e;
    // The secret is gone from here: it has to be pasted again
    if (needsPaste.value) step.value = 2;
  } finally {
    busy.value = false;
  }
}

async function finish() {
  if (busy.value) return;
  busy.value = true;
  error.value = null;
  const given = pasted.value.trim();
  pasted.value = '';
  try {
    await took(await api.postConnectionsSignInByIdFinish(name.value, { address: given }));
  } catch (e) {
    error.value = e;
  } finally {
    busy.value = false;
  }
}

function again() {
  stop();
  sign.value = undefined;
  error.value = null;
  step.value = 3;
}
</script>

<template>
  <div class="stack-3 google">
    <p class="muted small" aria-live="polite">Step {{ step }} of 5</p>

    <template v-if="step === 1">
      <h3>Let Google know your office</h3>
      <p>
        Google wants to know which app asks for your {{ service.id === 'gmail' ? 'mail' : 'calendar' }}. So you make
        your own "client" for your office. It is free, only for your own Google account, and you do it once.
      </p>
      <a :href="service.keys_url" target="_blank" rel="noopener noreferrer" class="button primary open">
        <ExternalLink aria-hidden="true" />Open Google's setup page
      </a>
      <ol class="stack list">
        <li>Sign in with your Google account, if Google asks.</li>
        <li>Choose a project, or make a new one. Any name will do.</li>
        <li>Give the client a name, such as <strong>AI Office</strong>.</li>
        <li>Leave <strong>Desktop app</strong> and <strong>Use this client for an AI-powered agent</strong> as they are.</li>
        <li>Agree to Google's policy and press <strong>Continue</strong>.</li>
        <li>Google shows a <strong>Client ID</strong> and a <strong>Client secret</strong>. Keep that page open for the next step.</li>
      </ol>
      <div class="row">
        <span class="grow" />
        <slot />
        <button type="button" class="button primary" @click="step = 2">I have the ID and secret</button>
      </div>
    </template>

    <form v-else-if="step === 2" class="stack-3" @submit.prevent="complete && (step = 3)">
      <h3>Paste the client ID and secret</h3>
      <label class="field">
        <span class="label">Client ID</span>
        <input v-model="clientId" class="input mono" name="client-id" autocomplete="off" required />
        <span class="hint">It ends in <code class="end">{{ ID_END }}</code>.</span>
      </label>
      <label class="field">
        <span class="label">Client secret</span>
        <input v-model="secret" class="input mono" name="client-secret" type="password" autocomplete="off" required />
        <span class="hint">Sent once, kept on the office's computer for you alone, and never shown again.</span>
      </label>
      <p v-if="swapped" class="note tone-warn" role="alert">
        <span>These two look swapped: the ID is the one that ends in {{ ID_END }}.</span>
        <button type="button" class="button small" @click="swap">Swap them</button>
      </p>
      <p v-else-if="id !== '' && !id.endsWith(ID_END)" class="note tone-warn" role="alert">
        <span>That is not a whole client ID yet: copy all of it, up to and with {{ ID_END }}.</span>
      </p>
      <p v-else-if="key.endsWith(ID_END)" class="note tone-warn" role="alert">
        <span>The secret field holds a client ID. Copy the secret instead: it is the other value on Google's page.</span>
      </p>
      <ErrorNote :error="error" />
      <div class="row">
        <button type="button" class="button ghost" @click="step = 1">Back</button>
        <span class="grow" />
        <slot />
        <button type="submit" class="button primary" :disabled="!complete">Continue</button>
      </div>
    </form>

    <form v-else-if="step === 3" class="stack-3" @submit.prevent="prepare">
      <h3>What may it do?</h3>
      <label class="choice">
        <input v-model="sending" type="radio" name="rights" :value="false" />
        <span><strong>Only read</strong><br /><span class="muted">{{ words.read }}</span></span>
      </label>
      <label class="choice">
        <input v-model="sending" type="radio" name="rights" :value="true" />
        <span>
          <strong>Read, send and change</strong><br />
          <span class="muted">{{ words.send }} The office asks you first each time, unless you say otherwise. Some actions, such as sending mail, may not work yet: Google can ask for its own approval, which the office can't pass on.</span>
        </span>
      </label>
      <p class="muted small">Workers get nothing yet: next you turn on tools, and choose which projects have them.</p>
      <ErrorNote :error="error" />
      <div class="row">
        <button type="button" class="button ghost" @click="newClient">Use another client</button>
        <span class="grow" />
        <slot />
        <button type="submit" class="button primary" :disabled="busy">{{ busy ? 'One moment…' : 'Continue' }}</button>
      </div>
    </form>

    <template v-else-if="step === 4">
      <h3>Sign in with Google</h3>
      <template v-if="sign?.state === 'failed'">
        <p class="note tone-danger" role="alert"><span>{{ sign.problem }}</span></p>
        <div class="row">
          <button type="button" class="button ghost" @click="newClient">Use another client</button>
          <span class="grow" />
          <slot />
          <button type="button" class="button primary" @click="again">Start again</button>
        </div>
      </template>
      <template v-else>
        <p>
          Google may warn that it <strong>hasn't verified this app</strong>. That is expected: it is your own client.
          Press <strong>Advanced</strong>, then <strong>Go to</strong> followed by the name you gave it. If Google shows
          boxes, leave them ticked.
        </p>
        <a :href="address" target="_blank" rel="noopener noreferrer" class="button primary open">
          <ExternalLink aria-hidden="true" />Sign in with Google
        </a>
        <p class="muted" role="status">Waiting for you to finish at Google. This goes on by itself.</p>
        <details :open="away">
          <summary>The page didn't open?</summary>
          <form class="stack-3 paste" @submit.prevent="finish">
            <p v-if="away" class="small">
              You are not on the office's own computer. So after you allow it, the browser says that it can't reach a
              page. That is fine.
            </p>
            <p class="small">
              If you see "This site can't be reached" after you allowed it, copy the whole address from the top of that
              tab (it starts with <code>http://127.0.0.1</code>) and paste it here.
            </p>
            <label class="field">
              <span class="label">Address of that page</span>
              <input v-model="pasted" class="input mono" name="address" autocomplete="off" required />
            </label>
            <div class="row">
              <span class="grow" />
              <button type="submit" class="button" :disabled="busy">Finish</button>
            </div>
          </form>
        </details>
        <ErrorNote :error="error" />
        <div class="row">
          <button type="button" class="button ghost" @click="again">Back</button>
          <span class="grow" />
          <slot />
        </div>
      </template>
    </template>

    <template v-else>
      <h3>Signed in</h3>
      <template v-if="sign?.missing">
        <p class="note tone-warn" role="alert">
          <span>You did not allow it to: {{ sign.missing.join(', ') }}. To change that, use "Sign in again" on the connection and leave the boxes ticked.</span>
        </p>
        <div class="row">
          <span class="grow" />
          <button type="button" class="button primary" @click="emit('added', name)">Go to its tools</button>
        </div>
      </template>
      <p v-else>Done.</p>
    </template>
  </div>
</template>

<style scoped>
.google { grid-template-columns: minmax(0, 1fr); overflow-wrap: anywhere; }
.google .row { flex-wrap: wrap; }
.open { width: fit-content; max-width: 100%; }
.list { padding-left: 20px; list-style: decimal; }
.choice { display: flex; gap: 10px; align-items: flex-start; }
.choice input { margin-top: 3px; flex: none; }
.paste { margin-top: 10px; }
.small { font-size: 12px; }
summary { cursor: pointer; }
</style>
