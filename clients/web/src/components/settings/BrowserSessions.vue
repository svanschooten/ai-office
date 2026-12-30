<script setup lang="ts">
/** What `ai-office session` does: the browsers that are signed in, and ending one. */
import { api, signOut } from '@/api/client';
import { keys } from '@/api/keys';
import { useBrowserSessions } from '@/api/settings';
import ActionDialog from '@/components/ActionDialog.vue';
import ErrorNote from '@/components/ErrorNote.vue';
import OnThisComputer from '@/components/OnThisComputer.vue';
import RelTime from '@/components/RelTime.vue';
import { dateTime } from '@/lib/format';
import { useQueryClient } from '@tanstack/vue-query';

const sessions = useBrowserSessions();
const client = useQueryClient();

async function end(id: string) {
  await api.deleteAuthSessionsById(id);
  await client.invalidateQueries({ queryKey: keys.browserSessions });
}
</script>

<template>
  <section class="panel stack-3">
    <header><h2>Signed-in browsers</h2></header>
    <p class="muted">
      Each may do what its token may. Signing one out leaves the token working: if you lost the device, revoke the
      token too.
    </p>
    <ErrorNote :error="sessions.error.value" />
    <div v-if="sessions.data.value" class="table-wrap">
      <table class="table">
        <thead>
          <tr>
            <th>Browser</th><th>Token</th><th>Since</th><th>Last used</th><th>Until</th>
            <th><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in sessions.data.value" :key="s.id">
            <td>
              {{ s.browser }}
              <span v-if="s.current" class="badge tone-accent">this one</span>
              <span v-if="s.remembered" class="badge tone-muted">remembered</span>
              <span v-if="s.onComputer" class="badge tone-muted" title="It may open files on the office's own computer">opens files</span>
            </td>
            <td>{{ s.token }}</td>
            <td><RelTime :at="s.createdAt" /></td>
            <td><RelTime :at="s.lastUsedAt" /></td>
            <td>{{ dateTime(s.expiresAt) }}</td>
            <td class="num">
              <ActionDialog
                label="Sign out"
                small
                variant="danger"
                :title="`Sign ${s.current ? 'this browser' : s.browser} out?`"
                :description="s.current ? 'You then sign in again here, with a link or a token.' : 'It needs a link or a token to get in again.'"
                :action="() => (s.current ? signOut() : end(s.id))"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-if="sessions.data.value?.length === 0" class="empty">No browser is signed in.</p>
    <OnThisComputer />
  </section>
</template>

<style scoped>
.badge { margin-left: 4px; }
</style>
