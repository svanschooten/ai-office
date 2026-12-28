import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { expect, it } from 'vitest';

it('knows the page to go back to when opened while signed out', async () => {
  // The router reads the address when it is loaded
  window.history.replaceState(null, '', '/projects?x=1');
  const { signedOut } = await import('@/api/client');
  const { router } = await import('@/router');
  const { default: App } = await import('@/App.vue');
  signedOut();
  const app = mount(App, {
    global: { plugins: [router, [VueQueryPlugin, { queryClient: new QueryClient() }]] },
  });
  await router.isReady();
  await flushPromises();
  expect(router.currentRoute.value).toMatchObject({ path: '/sign-in', query: { next: '/projects?x=1' } });
  app.unmount();
});
