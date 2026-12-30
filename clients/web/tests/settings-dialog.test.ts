import { flushPromises, mount } from '@vue/test-utils';
import { expect, it } from 'vitest';
import SettingsDialog from '@/components/settings/SettingsDialog.vue';

it('closes with a button, and starts at the first field', async () => {
  const wrapper = mount(SettingsDialog, {
    props: { open: true, title: 'A form' },
    slots: { default: '<input id="first" />' },
    attachTo: document.body,
  });
  await flushPromises();
  expect(document.activeElement?.id).toBe('first');
  const close = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Close');
  close!.click();
  await flushPromises();
  expect(wrapper.emitted('update:open')).toEqual([[false]]);
  wrapper.unmount();
});
