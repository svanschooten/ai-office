/**
 * What the browser runs of the web UI while no page of it is open: it shows
 * the notifications the office sends (ADR-039), takes what Android's share
 * menu hands over (ADR-044), and says when the office can't be reached. It
 * keeps nothing: every page and every answer comes from the office itself, so
 * it can't show an old one, and a shared file is held in memory only, until
 * the page has it.
 */
const NAME = 'AI.Office';
const page = (title, text, href, link) => `<!doctype html>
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
<h1>${title}</h1>
<p>${text}</p>
<p><a href="${href}">${link}</a></p>
</html>`;

const shown = (status, ...words) =>
  new Response(page(...words), {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    },
  });

const WHY_OFF = 'Is the computer it runs on awake, and is the office started there? Is this device on the same private network, such as Tailscale?';
const NOT_KEPT = 'Nothing was kept on this phone.';
// A new version takes over at once
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

const unreachable = () => shown(503, "The office can't be reached", WHY_OFF, '', 'Try again');

// What Android's share menu hands over (public/app.webmanifest). Any website
// can post the same, so this only shows a page, and holds a few files at most
const SHARE = '/share';
const MOST_FILES = 10;
const MOST_BYTES = 10 * 1024 * 1024;
/** All of them, and what a form puts around them. */
const MOST_BODY = MOST_FILES * MOST_BYTES + 64 * 1024;
/** How long a page has to ask for them. */
const HELD_MS = 60_000;

/** The files of one share, until its page takes them: that page alone knows the id. */
let held;

function drop() {
  const old = held;
  held = undefined;
  old?.done();
}

/** Resolves when they are gone: the browser keeps this running until then. */
function hold(id, files) {
  drop();
  return new Promise(resolve => {
    const timer = setTimeout(drop, HELD_MS);
    held = {
      id,
      files,
      done: () => {
        clearTimeout(timer);
        resolve();
      },
    };
  });
}

const notShared = (status, title, text, href = '/', link = 'Open the office') => ({
  response: shown(status, title, `${text} ${NOT_KEPT}`, href, link),
});

const officeOff = () => notShared(503, "The office can't be reached", `${WHY_OFF} Share it again once it is there.`);

const tooLarge = () => notShared(413, 'Too much to share', `Share at most ${MOST_FILES} files at a time, of 10 MB each.`);

async function officeState() {
  try {
    const answer = await fetch('/api/v1/office/status', {
      headers: { 'x-requested-with': 'ai-office-web' },
      signal: AbortSignal.timeout(10_000),
    });
    if (answer.status === 401) return 'signed-out';
    // Forbidden is signed in all the same
    return answer.ok || answer.status === 403 ? 'on' : 'off';
  } catch {
    return 'off';
  }
}

/** The body, or undefined once it is more than `most`: the rest isn't read. */
async function readUpTo(body, most) {
  const parts = [];
  let size = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(parts);
    size += value.byteLength;
    if (size > most) {
      await reader.cancel();
      return undefined;
    }
    parts.push(value);
  }
}

/** Only the files are taken: a title, text or link that comes along is not. */
async function filesIn(request, body) {
  try {
    const type = request.headers.get('content-type') ?? '';
    const form = await new Response(body, { headers: { 'content-type': type } }).formData();
    return form.getAll('files').filter(value => typeof value !== 'string');
  } catch {
    return [];
  }
}

async function share(request) {
  // Before anything is read: without the office nothing is taken
  const office = await officeState();
  if (office === 'off') return officeOff();
  if (office === 'signed-out') {
    return notShared(401, 'You are not signed in', 'Sign in on this phone, then share it again.', '/sign-in', 'Sign in');
  }
  const body = request.body === null ? new Blob([]) : await readUpTo(request.body, MOST_BODY);
  if (body === undefined) return tooLarge();
  const files = await filesIn(request, body);
  if (files.length === 0) return notShared(400, 'Nothing to share', 'No photo or file came along.');
  if (files.length > MOST_FILES || files.some(file => file.size > MOST_BYTES)) return tooLarge();
  // So that a website that posts at the same time can't put its files in place of yours
  const id = crypto.randomUUID();
  const until = hold(id, files);
  return { response: Response.redirect(new URL(`${SHARE}?id=${id}`, request.url).href, 303), until };
}

self.addEventListener('message', event => {
  if (event.data?.type !== 'take-share') return;
  const mine = held !== undefined && held.id === event.data.id;
  const files = mine ? held.files : [];
  if (mine) drop();
  event.ports[0]?.postMessage({ files });
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const { pathname } = new URL(request.url);
  // Pages only; anything else goes as if this weren't here
  if (request.mode !== 'navigate' || pathname.startsWith('/api/')) return;
  // Not one in a frame: what shares opens a page
  if (pathname === SHARE && request.method === 'POST' && request.destination === 'document') {
    const taken = share(request);
    event.respondWith(taken.then(({ response }) => response));
    event.waitUntil(taken.then(({ until }) => until));
    return;
  }
  const off = () => {
    if (pathname !== SHARE) return unreachable();
    drop();
    return officeOff().response;
  };
  event.respondWith(
    fetch(request).then(
      // From a proxy in front of the office, such as Tailscale Serve
      answer => ([502, 503, 504].includes(answer.status) ? off() : answer),
      off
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
