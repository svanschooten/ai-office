<script setup lang="ts">
import { KeyRound } from '@lucide/vue';
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { session, signIn, signInWithLink, takeLinkCode } from '@/api/client';
import ErrorNote from '@/components/ErrorNote.vue';
import ThemeSwitch from '@/components/ThemeSwitch.vue';

const token = ref('');
const remember = ref(false);
const busy = ref(false);
const error = ref<unknown>(null);
const router = useRouter();
const route = useRoute();

async function enter() {
  const next = route.query['next'];
  await router.replace(typeof next === 'string' && next.startsWith('/') ? next : '/inbox');
}

/** A link opened in the tab that shows this page doesn't load it again. */
async function openLink() {
  const code = takeLinkCode();
  if (code === undefined) return;
  busy.value = true;
  error.value = null;
  await signInWithLink(code);
  busy.value = false;
  if (session.status === 'signed-in') await enter();
}

onMounted(() => window.addEventListener('hashchange', openLink));
onBeforeUnmount(() => window.removeEventListener('hashchange', openLink));

async function submit() {
  busy.value = true;
  error.value = null;
  try {
    await signIn(token.value.trim(), remember.value);
    token.value = '';
    await enter();
  } catch (e) {
    error.value = e;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="sign-in">
    <form class="panel stack-3" @submit.prevent="submit">
      <div>
        <h1>AI.Office</h1>
        <p class="muted">
          Run <code>ai-office open</code> on the machine of your office. It opens this page signed
          in, or shows a link that does.
        </p>
      </div>
      <ErrorNote v-if="error === null" :error="session.linkError" />
      <label class="field">
        <span class="label">Or an access token</span>
        <input
          v-model="token"
          class="input mono"
          type="password"
          autocomplete="current-password"
          required
        />
        <span class="hint">
          You can make one with
          <code>ai-office token create --name web --scopes read,interact,approve,admin</code>.
          The page keeps a session cookie, never the token.
        </span>
      </label>
      <div class="field">
        <label class="row">
          <input v-model="remember" type="checkbox" aria-describedby="remember-hint" />
          Remember this browser
        </label>
        <span id="remember-hint" class="hint">
          It stays signed in until you don't use it for 30 days, a year at most. Leave it off on a
          computer you share.
        </span>
      </div>
      <ErrorNote :error="error" />
      <div class="row">
        <ThemeSwitch />
        <span class="grow" />
        <button class="button primary" type="submit" :disabled="busy || token.trim() === ''">
          <KeyRound aria-hidden="true" />Sign in
        </button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.sign-in { min-height: 100vh; display: grid; place-items: center; padding: var(--space-3); }
form { width: min(460px, 100%); }
h1 { color: var(--accent-fg); }
code { overflow-wrap: anywhere; }
</style>
