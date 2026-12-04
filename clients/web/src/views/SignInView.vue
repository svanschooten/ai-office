<script setup lang="ts">
import { KeyRound } from '@lucide/vue';
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { signIn } from '@/api/client';
import ErrorNote from '@/components/ErrorNote.vue';
import ThemeSwitch from '@/components/ThemeSwitch.vue';

const token = ref('');
const busy = ref(false);
const error = ref<unknown>(null);
const router = useRouter();
const route = useRoute();

async function submit() {
  busy.value = true;
  error.value = null;
  try {
    await signIn(token.value.trim());
    token.value = '';
    const next = route.query['next'];
    await router.replace(typeof next === 'string' && next.startsWith('/') ? next : '/inbox');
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
        <p class="muted">Sign in with an access token of your office.</p>
      </div>
      <label class="field">
        <span class="label">Token</span>
        <input
          v-model="token"
          class="input mono"
          type="password"
          autocomplete="current-password"
          required
          autofocus
        />
        <span class="hint">
          Make one with
          <code>ai-office token create --name web --scopes read,interact,approve,admin</code>.
          The page keeps a session cookie, never the token.
        </span>
      </label>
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
