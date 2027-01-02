<script setup lang="ts">
/** What `ai-office token` does: make, limit and revoke access tokens. */
import type { Token } from '@svanschooten/ai-office-contract';
import { Copy, KeyRound } from '@lucide/vue';
import { useQueryClient } from '@tanstack/vue-query';
import { computed, reactive, ref } from 'vue';
import { api, type Scope } from '@/api/client';
import { keys } from '@/api/keys';
import { useProjects } from '@/api/queries';
import { useBrowserSessions, useTokens } from '@/api/settings';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import RelTime from '@/components/RelTime.vue';
import { useAction } from '@/lib/action';
import { dateTime, now } from '@/lib/format';

const SCOPES: { id: Scope; about: string }[] = [
  { id: 'read', about: 'see projects, workers, the inbox, usage and events' },
  { id: 'interact', about: 'write messages and answer questions' },
  { id: 'approve', about: 'start, change and delete projects, decide on teams, plans and budgets, control workers' },
  { id: 'admin', about: 'change settings and positions, and make tokens: this amounts to every scope' },
];
const DAY = 86_400_000;

const tokens = useTokens();
const sessions = useBrowserSessions();
const projects = useProjects();
const client = useQueryClient();
const { busy, error, run } = useAction();

const blank = () => ({ name: '', scopes: ['read'] as Scope[], days: 90, limited: false, projects: [] as string[] });
const form = reactive(blank());
/** The token just made, until you leave or dismiss it; it is kept nowhere. */
const made = ref<{ name: string; token: string } | undefined>(undefined);
const copied = ref(false);

const showEnded = ref(false);
const ended = (t: Token) =>
  t.revokedAt !== undefined || (t.expiresAt !== undefined && Date.parse(t.expiresAt) <= now.value);
const shown = computed(() => (tokens.data.value ?? []).filter(t => showEnded.value || !ended(t)));
const ownToken = computed(() => sessions.data.value?.find(s => s.current)?.tokenId);
const names = computed(() => new Map((projects.data.value ?? []).map(p => [p.id, p.name ?? p.description])));

async function create() {
  copied.value = false;
  await run(async () => {
    const { name, token } = await api.postTokens({
      name: form.name.trim(),
      scopes: form.scopes,
      ...(form.limited ? { projects: form.projects } : {}),
      ...(form.days === 0 ? {} : { expiresAt: new Date(Date.now() + form.days * DAY).toISOString() }),
    });
    made.value = { name, token };
    Object.assign(form, blank());
  }, [keys.tokens]);
}

async function copy() {
  try {
    await navigator.clipboard.writeText(made.value!.token);
    copied.value = true;
  } catch {
    // Not allowed here: it can still be selected
  }
}

async function revoke(id: string) {
  await api.deleteTokensById(id);
  // With your own you are signed out, and these say so
  await Promise.all(
    [keys.tokens, keys.browserSessions].map(queryKey => client.invalidateQueries({ queryKey }))
  );
}

const consequence = (t: Token) =>
  [
    'It stops working at once, and its browsers are signed out.',
    ...(t.id === ownToken.value ? ['You are signed in with it here, so that includes you.'] : []),
    ...(t.bootstrap
      ? ["The CLI on the office's own machine uses it: to get in again there, delete the file credentials in the office's folder and restart the daemon."]
      : []),
  ].join(' ');
</script>

<template>
  <section class="panel stack-3">
    <header class="row">
      <h2 class="grow">Access tokens</h2>
      <label class="row muted"><input v-model="showEnded" type="checkbox" /> Show ended</label>
    </header>
    <p class="muted">For the CLI on another machine, a script or an assistant. Give each its own, with no more than it needs.</p>
    <ErrorNote :error="tokens.error.value" />
    <div v-if="tokens.data.value" class="table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>Name</th><th>May</th><th>Projects</th><th>Last used</th><th>Until</th>
            <th><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="t in shown" :key="t.id">
            <td>{{ t.name }} <span v-if="t.bootstrap" class="badge tone-muted">this office's CLI</span></td>
            <td>{{ t.scopes.join(', ') }}</td>
            <td>{{ t.projects === undefined ? 'all' : t.projects.map(p => names.get(p) ?? p).join(', ') }}</td>
            <td><RelTime v-if="t.lastUsedAt" :at="t.lastUsedAt" /><template v-else>never</template></td>
            <td>
              <span v-if="ended(t)" class="badge tone-danger">{{ t.revokedAt ? 'revoked' : 'expired' }}</span>
              <template v-else>{{ t.expiresAt ? dateTime(t.expiresAt) : 'no end' }}</template>
            </td>
            <td class="num">
              <ActionDialog
                v-if="!ended(t)"
                label="Revoke"
                small
                variant="danger"
                :title="`Revoke ${t.name}?`"
                :description="consequence(t)"
                :action="() => revoke(t.id)"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="made" class="note tone-ok made" role="status">
      <span>Token <b>{{ made.name }}</b>. Copy it now: it is not shown again.</span>
      <div class="row">
        <input class="input mono secret" readonly aria-label="The new token" :value="made.token" @focus="($event.target as HTMLInputElement).select()" />
        <button class="button" type="button" @click="copy"><Copy aria-hidden="true" />{{ copied ? 'Copied' : 'Copy' }}</button>
        <button class="button ghost" type="button" @click="made = undefined">Done</button>
      </div>
    </div>

    <form class="stack-3" @submit.prevent="create">
      <h3>New token</h3>
      <div class="row">
        <label class="field grow">
          <span class="label">Name</span>
          <input v-model="form.name" class="input" maxlength="100" placeholder="What it is for" required />
        </label>
        <label class="field">
          <span class="label">Works for</span>
          <select v-model.number="form.days" class="select">
            <option :value="30">30 days</option>
            <option :value="90">90 days</option>
            <option :value="365">A year</option>
            <option :value="0">No end</option>
          </select>
        </label>
      </div>
      <fieldset class="stack">
        <legend class="label">It may</legend>
        <label v-for="s in SCOPES" :key="s.id" class="row">
          <input v-model="form.scopes" type="checkbox" :value="s.id" />
          <span><b>{{ s.id }}</b>: {{ s.about }}</span>
        </label>
      </fieldset>
      <fieldset class="stack">
        <legend class="label">Projects</legend>
        <label class="row"><input v-model="form.limited" type="checkbox" /> Only these projects</label>
        <template v-if="form.limited">
          <label v-for="p in projects.data.value" :key="p.id" class="row project">
            <input v-model="form.projects" type="checkbox" :value="p.id" /> {{ names.get(p.id) }}
          </label>
          <p v-if="projects.data.value?.length === 0" class="muted">There are no projects yet.</p>
        </template>
      </fieldset>
      <ErrorNote :error="error" />
      <div class="row">
        <span class="grow" />
        <button
          class="button primary"
          type="submit"
          :disabled="busy || form.name.trim() === '' || form.scopes.length === 0 || (form.limited && form.projects.length === 0)"
        >
          <KeyRound aria-hidden="true" />Make token
        </button>
      </div>
    </form>
  </section>
</template>

<style scoped>
fieldset { border: 0; margin: 0; padding: 0; }
.project { padding-left: 20px; }
.made { display: grid; gap: var(--space-2); }
.secret { flex: 1 1 420px; width: auto; min-width: 0; }
.made .button svg { margin: 0; color: inherit; }
</style>
