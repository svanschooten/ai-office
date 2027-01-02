import { createRouter, createWebHistory } from 'vue-router';
import { session } from './api/client';
import { firstPage } from './lib/first-run';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    // Always left for another, below
    { path: '/', component: () => import('./views/InboxView.vue') },
    { path: '/start', component: () => import('./views/StartView.vue') },
    {
      path: '/sign-in',
      component: () => import('./views/SignInView.vue'),
      meta: { public: true },
    },
    { path: '/inbox', component: () => import('./views/InboxView.vue') },
    // What came by Android's share menu (ADR-044)
    { path: '/share', component: () => import('./views/ShareView.vue') },
    { path: '/projects', component: () => import('./views/ProjectsView.vue') },
    {
      path: '/projects/:id',
      component: () => import('./views/ProjectView.vue'),
      props: true,
    },
    { path: '/routines', component: () => import('./views/RoutinesView.vue') },
    { path: '/workers', component: () => import('./views/WorkersView.vue') },
    { path: '/memory', component: () => import('./views/MemoryView.vue') },
    { path: '/lessons', component: () => import('./views/LessonsView.vue') },
    // The office building (design/GAME.md)
    { path: '/office', component: () => import('./views/OfficeView.vue') },
    { path: '/activity', component: () => import('./views/ActivityView.vue') },
    { path: '/usage', component: () => import('./views/UsageView.vue') },
    { path: '/benchmarks', component: () => import('./views/BenchmarksView.vue') },
    { path: '/audit', component: () => import('./views/AuditView.vue') },
    {
      path: '/settings',
      component: () => import('./views/SettingsView.vue'),
      children: [
        { path: '', redirect: '/settings/backends' },
        {
          path: 'backends',
          component: () => import('./components/settings/BackendsPanel.vue'),
        },
        {
          path: 'templates',
          component: () => import('./components/settings/TemplatesPanel.vue'),
        },
        {
          path: 'tools',
          component: () => import('./components/settings/ToolsPanel.vue'),
        },
        {
          path: 'health',
          component: () => import('./components/settings/HealthPanel.vue'),
        },
        {
          path: 'access',
          component: () => import('./components/settings/AccessPanel.vue'),
        },
        {
          path: 'office',
          component: () => import('./components/settings/OfficePanel.vue'),
        },
      ],
    },
    { path: '/:rest(.*)*', redirect: '/inbox' },
  ],
});

router.beforeEach(async to => {
  const signedIn = session.status === 'signed-in';
  if (to.meta['public'] === true) {
    return signedIn ? (to.query['next'] as string | undefined) ?? '/' : true;
  }
  if (signedIn && to.path === '/') return firstPage();
  return signedIn ? true : { path: '/sign-in', query: { next: to.fullPath } };
});
