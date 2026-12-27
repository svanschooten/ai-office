import { ApiRequestError, type Backend } from '@svanschooten/ai-office-contract';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keys } from '@/api/keys';

const api = {
  deleteBackendsById: vi.fn(),
  patchCeo: vi.fn(),
  patchWorkersById: vi.fn(),
};
vi.mock('@/api/client', () => ({
  api,
  describeError: (error: unknown) => (error as Error).message,
}));
const { default: RemoveBackend } = await import('@/components/settings/RemoveBackend.vue');

const backend = (id: string) => ({ id }) as Backend;
const inUse = (...uses: [string, string][]) =>
  new ApiRequestError(
    'in use',
    409,
    'conflict',
    uses.map(([path, message]) => ({ path, message }))
  );
/** A picker that shows what it was given and takes what is typed. */
const picker = {
  props: ['modelValue', 'backend', 'except'],
  emits: ['update:modelValue'],
  template: `<input :value="modelValue" @input="$emit('update:modelValue', $event.target.value)" />`,
};

async function dialog(others = [backend('claude')]) {
  const client = new QueryClient();
  const refreshed = vi.spyOn(client, 'invalidateQueries');
  const view = mount(RemoveBackend, {
    props: { backend: backend('old'), others, open: false },
    global: {
      plugins: [[VueQueryPlugin, { queryClient: client }]],
      stubs: {
        SettingsDialog: { template: '<div><slot /></div>' },
        BackendSelect: { ...picker, name: 'BackendSelect' },
        ModelSelect: { ...picker, name: 'ModelSelect' },
      },
    },
  });
  await view.setProps({ open: true });
  const button = (text: string) => view.findAll('button').find(b => b.text().startsWith(text));
  const remove = async () => {
    await button('Remove')!.trigger('click');
    await flushPromises();
  };
  const move = async (model: string) => {
    await view.getComponent({ name: 'ModelSelect' }).get('input').setValue(model);
    await view.get('form').trigger('submit');
    await flushPromises();
  };
  const closed = () => view.emitted('update:open')?.at(-1)?.[0] === false;
  return { view, button, remove, move, closed, refreshed };
}

beforeEach(() => {
  for (const call of Object.values(api)) call.mockReset().mockResolvedValue({});
});

describe('RemoveBackend', () => {
  it('removes one nothing uses, and refreshes the lists', async () => {
    const { remove, closed, refreshed } = await dialog();
    await remove();
    expect(api.deleteBackendsById).toHaveBeenCalledWith('old');
    expect(closed()).toBe(true);
    expect(refreshed.mock.calls).toEqual([
      [{ queryKey: keys.backends }],
      [{ queryKey: keys.providers }],
    ]);
  });

  it('moves the CEO and the workers that use it, then removes it', async () => {
    api.deleteBackendsById.mockRejectedValueOnce(
      inUse(['ceo', 'the CEO calls it'], ['workers.w1', 'Ada calls it'])
    );
    const { view, button, remove, move, closed } = await dialog();
    await remove();
    expect(closed()).toBe(false);
    expect(view.findAll('li').map(li => li.text())).toEqual([
      'ceo the CEO calls it',
      'workers.w1 Ada calls it',
    ]);
    expect(button('Remove')).toBeUndefined();
    expect(button('Move 2 and remove')).toBeDefined();

    // Without a model there is nothing to move them to
    await move('  ');
    expect(api.patchCeo).not.toHaveBeenCalled();

    await move(' haiku ');
    const to = { backend: 'claude', model: 'haiku' };
    expect(api.patchCeo).toHaveBeenCalledWith(to);
    expect(api.patchWorkersById).toHaveBeenCalledWith('w1', to);
    expect(api.deleteBackendsById).toHaveBeenCalledTimes(2);
    expect(closed()).toBe(true);
  });

  it('keeps it when a move fails', async () => {
    api.deleteBackendsById.mockRejectedValueOnce(inUse(['workers.w1', 'a']));
    api.patchWorkersById.mockRejectedValue(new Error('No such model'));
    const { view, remove, move, closed } = await dialog();
    await remove();
    await move('haiku');
    expect(view.text()).toContain('No such model');
    expect(api.deleteBackendsById).toHaveBeenCalledTimes(1);
    expect(closed()).toBe(false);
  });

  it('names the templates that must be changed first', async () => {
    api.deleteBackendsById.mockRejectedValueOnce(
      inUse(['ceo', 'a'], ['positions.coder', 'b'], ['positions.tester', 'c'])
    );
    const { view, button, remove } = await dialog();
    await remove();
    expect(view.text()).toContain('2 position templates default to it: coder, tester');
    expect(view.text()).toContain('must be changed first');
    expect(button('Move 1')!.attributes('disabled')).toBeDefined();
  });

  it('can not move anything without another backend', async () => {
    api.deleteBackendsById.mockRejectedValueOnce(inUse(['ceo', 'a']));
    const { view, button, remove, move } = await dialog([]);
    await remove();
    expect(view.text()).toContain('Add another backend first');
    expect(button('Move 1')!.attributes('disabled')).toBeDefined();
    await move('haiku');
    expect(api.patchCeo).not.toHaveBeenCalled();
  });

  it('shows any other failure, and forgets it when opened again', async () => {
    api.deleteBackendsById.mockRejectedValue(new ApiRequestError('Not allowed', 403));
    const { view, button, remove } = await dialog();
    await remove();
    expect(view.text()).toContain('Not allowed');
    expect(button('Remove')).toBeDefined();
    await view.setProps({ open: false });
    await view.setProps({ open: true });
    expect(view.text()).not.toContain('Not allowed');
  });
});
