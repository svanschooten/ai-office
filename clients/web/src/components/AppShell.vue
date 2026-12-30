<script setup lang="ts">
import {
  Activity,
  BookUser,
  Bot,
  Building2,
  CalendarClock,
  ChartColumn,
  FlaskConical,
  FolderKanban,
  Hourglass,
  Inbox,
  Lightbulb,
  LogOut,
  Menu,
  Settings,
  ShieldCheck,
  WifiOff,
} from '@lucide/vue';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { may, session, signOut } from '@/api/client';
import { live } from '@/api/live';
import { useInbox, useLessonProposals, useMemoryProposals, usePendingStaff, useProjects, useStatus } from '@/api/queries';
import { withoutDecisions } from '@/lib/inbox';
import { waitsOf } from '@/lib/backends';
import { clock, dateTime } from '@/lib/format';
import { AWAITS_USER, roomWait } from '@/lib/states';
import { room, shell } from '@/office/view-options';
import NotificationBell from './NotificationBell.vue';
import RestartBanner from './settings/RestartBanner.vue';
import TrialBanner from './settings/TrialBanner.vue';
import ThemeSwitch from './ThemeSwitch.vue';

const status = useStatus();
const inbox = useInbox();
const projects = useProjects();
const staff = usePendingStaff();
const proposals = useLessonProposals();
const facts = useMemoryProposals();
const router = useRouter();
const route = useRoute();

/** Everything that waits for the user. */
const waiting = computed(() => {
  const decisions = projects.data.value?.filter(p => AWAITS_USER.includes(p.status)) ?? [];
  const requests = staff.data.value ?? [];
  const messages = withoutDecisions(inbox.data.value ?? [], decisions, requests);
  return messages.length + decisions.length + requests.length;
});

const nav = computed(() => [
  { to: '/inbox', label: 'Inbox', icon: Inbox, count: waiting.value },
  { to: '/projects', label: 'Projects', icon: FolderKanban },
  { to: '/routines', label: 'Routines', icon: CalendarClock },
  { to: '/workers', label: 'Workers', icon: Bot },
  { to: '/lessons', label: 'Lessons', icon: Lightbulb, count: proposals.data.value?.length ?? 0 },
  { to: '/memory', label: 'Memory', icon: BookUser, count: facts.data.value?.items.length ?? 0 },
  { to: '/office', label: 'Building', icon: Building2, preview: true },
  { to: '/activity', label: 'Activity', icon: Activity },
  { to: '/usage', label: 'Usage', icon: ChartColumn },
  { to: '/benchmarks', label: 'Benchmarks', icon: FlaskConical },
  { to: '/audit', label: 'Audit', icon: ShieldCheck },
  ...(may('admin') ? [{ to: '/settings', label: 'Settings', icon: Settings }] : []),
]);

const office = computed(() => {
  const s = status.data.value;
  if (s === undefined) return undefined;
  const faults = s.scheduler.faults.filter(f => f.resumedAt === undefined);
  return {
    workers: s.activeWorkersCount,
    // A daemon before 0.3.0 doesn't tell which turns stand still
    running: s.scheduler.running.length - (s.scheduler.standing?.length ?? 0),
    generating: s.isGenerating,
    faults: faults.length,
    room: roomWait(s),
    waits: waitsOf(s),
  };
});

watch(
  () => route.fullPath,
  () => (shell.menu = false)
);

const menuButton = ref<HTMLButtonElement>();
/** Without choosing a page: back to where it was opened. */
function closeMenu() {
  if (!shell.menu) return;
  shell.menu = false;
  menuButton.value?.focus();
}

async function leave() {
  await signOut();
  await router.push('/sign-in');
}

/** The name the daemon gives the token of the office itself; it tells a user nothing. */
const OWN_TOKEN = 'bootstrap';
</script>

<template>
  <div class="shell" :class="[room, { 'menu-open': shell.menu }]" @keydown.esc="closeMenu">
    <!-- On a phone the menu lies over its own button -->
    <div v-if="shell.menu" class="behind-menu" @click="closeMenu" />
    <div class="rail">
    <nav class="nav" aria-label="Main">
      <div class="brand display">AI.Office</div>
      <RouterLink
        v-for="item in nav"
        :key="item.to"
        :to="item.to"
        class="nav-link"
        :class="{ preview: 'preview' in item }"
        active-class="on"
      >
        <component :is="item.icon" aria-hidden="true" />
        {{ item.label }}
        <span v-if="'preview' in item" class="badge tone-muted tag">Preview</span>
        <span v-if="item.count" class="count" :aria-label="`${item.count} waiting`">
          {{ item.count }}
        </span>
      </RouterLink>
    </nav>
    </div>
    <div class="main">
      <header class="topbar">
        <button
          ref="menuButton"
          class="button ghost small menu-button"
          type="button"
          aria-label="Menu"
          :aria-expanded="shell.menu"
          @click="shell.menu = !shell.menu"
        >
          <Menu aria-hidden="true" />
        </button>
        <div class="office row">
          <span
            v-if="live.status === 'live'"
            class="badge tone-ok pulse"
            title="Following the office live"
          >
            <span class="lamp" aria-hidden="true" />Live
          </span>
          <span
            v-else-if="live.status === 'offline'"
            class="badge tone-danger"
            title="The event stream is lost; trying again"
          >
            <WifiOff aria-hidden="true" />Offline
          </span>
          <span v-else class="badge tone-muted">Connecting</span>
          <template v-if="office">
            <span class="muted">
              <b class="mono">{{ office.workers }}</b> workers ·
              <b class="mono">{{ office.running }}</b> turns running
            </span>
            <span v-if="office.room" class="badge tone-info" :title="office.room.why">
              <Hourglass aria-hidden="true" />{{ office.room.count }} waiting for room on this PC
            </span>
            <span v-for="w in office.waits" :key="w.backend" class="badge tone-warn waits" :title="`Can’t be reached since ${dateTime(w.since)}: ${w.error}. Its agents go on by themselves once it answers.`">
              <Hourglass aria-hidden="true" />Waiting for {{ w.backend }}, away since {{ clock(w.since) }}
            </span>
            <span v-if="office.faults" class="badge tone-danger">
              {{ office.faults }} backend{{ office.faults === 1 ? '' : 's' }} faulted
            </span>
          </template>
        </div>
        <span class="grow" />
        <NotificationBell />
        <ThemeSwitch />
        <span v-if="session.name && session.name !== OWN_TOKEN" class="muted who">{{ session.name }}</span>
        <button class="button ghost small" type="button" title="Sign out" @click="leave">
          <LogOut aria-hidden="true" /><span class="sr-only">Sign out</span>
        </button>
      </header>
      <div class="notices">
        <RestartBanner />
        <TrialBanner />
        <!-- The top bar says so, but is not there in fullscreen -->
        <p v-if="room === 'fullscreen' && live.status === 'offline'" class="note tone-danger offline" role="status">
          <WifiOff aria-hidden="true" /><span>Offline: the event stream is lost; trying again.</span>
        </p>
      </div>
      <main id="content">
        <slot />
      </main>
    </div>
  </div>
</template>

<style scoped>
.shell { display: grid; grid-template-columns: 200px minmax(0, 1fr); min-height: 100vh; }
.rail { background: var(--sunken); border-right: 1px solid var(--border); }
.nav {
  background: var(--sunken);
  padding: var(--space-3) var(--space-2); display: flex; flex-direction: column; gap: 2px;
  position: sticky; top: 0; height: 100vh;
}
.brand { font-weight: 700; font-size: 16px; padding: 4px 10px 16px; color: var(--accent-fg); letter-spacing: 0.02em; }
.nav-link {
  display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: var(--radius);
  color: var(--text); text-decoration: none; font-weight: 500;
}
.nav-link svg { width: 16px; height: 16px; color: var(--text-muted); }
.nav-link:hover { background: color-mix(in srgb, var(--accent-fill) 8%, transparent); }
.nav-link.on { background: color-mix(in srgb, var(--accent-fill) 16%, transparent); color: var(--accent-fg); font-weight: 600; }
.nav-link.on svg { color: var(--accent-fg); }
.nav-link .count { margin-left: auto; }
.nav-link .tag { margin-left: auto; font-size: 9px; padding: 0 5px; }
/* The building needs a wide screen and a mouse (design/GAME.md) */
@media (max-width: 1023px) { .nav-link.preview { display: none; } }
[data-style='retro'] .nav-link.on { background: var(--surface); box-shadow: inset 3px 0 0 var(--accent-fg); border-radius: 0 var(--radius) var(--radius) 0; }
.main { display: flex; flex-direction: column; min-width: 0; }
.topbar {
  display: flex; align-items: center; gap: var(--space-2); padding: 8px var(--space-5);
  border-bottom: 1px solid var(--border); background: var(--surface); position: sticky; top: 0; z-index: 10;
  flex-wrap: wrap;
}
.office { gap: 10px; font-size: 12px; min-width: 0; }
/* A long name of a backend wraps on a phone, rather than widen the page */
.office .waits { white-space: normal; overflow-wrap: anywhere; }
.who { font-size: 12px; }
.menu-button { display: none; }

/* Shown where the menu lies over the page */
.behind-menu { display: none; position: fixed; z-index: 35; inset: 0; background: rgb(0 0 0 / 0.4); }

/* The building with the menu folded away, and alone on the screen (office/view-options.ts) */
.shell.theatre, .shell.fullscreen { grid-template-columns: minmax(0, 1fr); }
.theatre .rail { display: contents; }
.theatre .nav { display: none; position: fixed; z-index: 40; width: 220px; top: 45px; height: calc(100vh - 45px); box-shadow: 0 0 24px rgb(0 0 0 / 0.3); }
.theatre.menu-open .nav { display: flex; }
.theatre .behind-menu { display: block; }
.theatre .menu-button { display: inline-flex; }
.theatre .topbar { padding-left: var(--space-3); }
.fullscreen .rail, .fullscreen .topbar { display: none; }
/* Over the building, which has the whole screen, but under a dialog */
.fullscreen .notices { position: fixed; z-index: 30; top: 0; left: 50%; transform: translateX(-50%); width: max-content; max-width: min(640px, 90vw); }
.offline { margin: var(--space-3) var(--space-5) 0; }

@media (max-width: 760px) {
  .shell { grid-template-columns: minmax(0, 1fr); }
  .rail { display: contents; }
  .nav { display: none; position: fixed; z-index: 40; width: 220px; box-shadow: 0 0 24px rgb(0 0 0 / 0.3); }
  .menu-open .nav { display: flex; }
  .behind-menu { display: block; }
  .menu-button { display: inline-flex; }
  .topbar { padding: 8px var(--space-3); }
}
</style>
