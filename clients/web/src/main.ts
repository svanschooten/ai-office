import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/700.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans/700.css';
import '@fontsource/ibm-plex-serif/500.css';
import '@fontsource/ibm-plex-serif/600.css';
import '@fontsource/ibm-plex-serif/700.css';
import '@fontsource/courier-prime/400.css';
import '@fontsource/courier-prime/700.css';
import '@design/sheets/tokens.css';
import './styles/app.css';
import './lib/theme';
import { QueryCache, QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createApp } from 'vue';
import {
  checkSession,
  isUnauthorized,
  session,
  signedOut,
  signInWithLink,
  takeLinkCode,
} from './api/client';
import App from './App.vue';
import { startWorker } from './lib/push';
import { takeShare } from './lib/share';
import { router } from './router';

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: error => {
      if (isUnauthorized(error)) signedOut();
    },
  }),
  defaultOptions: {
    queries: {
      // The live stream says when something changed
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      retry: (count, error) => !isUnauthorized(error) && count < 2,
    },
  },
});

void startWorker();
// At once: the service worker holds the files for a short time only
if (window.location.pathname === '/share') takeShare();

const code = takeLinkCode();
if (code !== undefined) await signInWithLink(code);
// Without a link, or with one that fails, an earlier session may still hold
if (session.status !== 'signed-in') await checkSession();

createApp(App)
  .use(router)
  .use(VueQueryPlugin, { queryClient })
  .mount('#app');
