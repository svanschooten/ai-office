import { VueQueryPlugin } from '@tanstack/vue-query';
import { mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';

const live = reactive({
  restarting: undefined as 'quiet' | 'now' | undefined,
  refused: undefined as { seq: number; settings: string[]; error: string } | undefined,
});
const dismissRefused = vi.fn(() => (live.refused = undefined));
vi.mock('@/api/live', () => ({ live, dismissRefused, restartAsked: vi.fn() }));
vi.mock('@/api/client', () => ({ api: {}, may: () => true }));

const { default: RestartBanner } = await import('@/components/settings/RestartBanner.vue');

it('says which settings the office went back from, until dismissed', async () => {
  const view = mount(RestartBanner, { global: { plugins: [VueQueryPlugin] } });
  expect(view.text()).toBe('');
  live.refused = { seq: 1, settings: ['server'], error: 'port in use' };
  await nextTick();
  expect(view.get('[role=alert]').text()).toMatch(/new\s+server settings.*previous ones: port in use/s);
  await view.get('button').trigger('click');
  expect(dismissRefused).toHaveBeenCalled();
  expect(view.find('[role=alert]').exists()).toBe(false);
});
