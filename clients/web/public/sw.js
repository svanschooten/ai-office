/**
 * What the browser runs of the web UI while no page of it is open: it shows
 * the notifications the office sends (ADR-039), and a short page when the
 * office can't be reached. It keeps nothing: every page and every answer
 * comes from the office itself, so it can't show an old one.
 */
const NAME = 'AI.Office';
const OFFLINE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${NAME}</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 16px/1.5 system-ui, sans-serif; margin: 20vh auto 0; max-width: 28rem; padding: 0 24px; }
  h1 { font-size: 1.4rem; }
  a { display: inline-block; padding: 10px 0; }
</style>
<h1>The office can't be reached</h1>
<p>Is the computer it runs on awake, and is the office started there? Is this device on the same private network, such as Tailscale?</p>
<p><a href="">Try again</a></p>
</html>`;

// A new version takes over at once
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

const unreachable = () =>
  new Response(OFFLINE, {
    status: 503,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
    },
  });

self.addEventListener('fetch', event => {
  const { request } = event;
  // Pages only; anything else goes as if this weren't here
  if (request.mode !== 'navigate' || new URL(request.url).pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(request).then(
      // From a proxy in front of the office, such as Tailscale Serve
      answer => ([502, 503, 504].includes(answer.status) ? unreachable() : answer),
      unreachable
    )
  );
});

/** Safari takes the permission away after a push that shows nothing, so there it always shows. */
const MUST_SHOW = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Android/.test(navigator.userAgent);

/** There a new page opens in the app on the home screen, if there is one; one that is there may be a tab of the browser. */
const OPENS_THE_APP = /Android/.test(navigator.userAgent);

const windows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });

async function show(data) {
  let told = {};
  try {
    told = data.json();
  } catch {
    // Shown all the same: the browser asks for that
  }
  // A page in use tells it itself (src/lib/notifications.ts)
  if (told.test !== true && !MUST_SHOW && (await windows()).some(page => page.focused)) return;
  await self.registration.showNotification(NAME, {
    body: told.text ?? 'Something in your office waits for you',
    icon: '/icons/app-192.png',
    badge: '/icons/badge-96.png',
    tag: told.tag,
    data: { projectId: told.projectId },
  });
}

self.addEventListener('push', event => event.waitUntil(show(event.data)));

async function open(projectId) {
  const pages = (await windows()).filter(page => new URL(page.url).pathname !== '/sign-in');
  const page = pages.find(({ focused }) => focused) ?? (OPENS_THE_APP ? undefined : pages[0]);
  if (page !== undefined) {
    try {
      await page.focus();
      page.postMessage({ type: 'open-notification', projectId });
      return;
    } catch {
      // Gone meanwhile
    }
  }
  await self.clients.openWindow(projectId === undefined ? '/inbox' : `/projects/${encodeURIComponent(projectId)}`);
}

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(open(event.notification.data?.projectId));
});

/** The browser moved to another address: the office is told, if this one is still signed in. */
async function moved({ oldSubscription, newSubscription }) {
  const key = oldSubscription?.options.applicationServerKey;
  const next =
    newSubscription ??
    (key ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null);
  if (next === null) return;
  const { endpoint, keys } = next.toJSON();
  await fetch('/api/v1/notifications/phone', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'ai-office-web' },
    body: JSON.stringify({ endpoint, keys }),
  });
}

self.addEventListener('pushsubscriptionchange', event => event.waitUntil(moved(event)));
