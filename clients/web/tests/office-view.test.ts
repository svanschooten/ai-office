import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The window's width, as the view's media query sees it. */
const width = { wide: true, changed: new Set<() => void>() };
vi.stubGlobal('matchMedia', (query: string) => ({
  get matches() {
    return query.includes('min-width') && width.wide;
  },
  addEventListener: (_: string, f: () => void) => query.includes('min-width') && width.changed.add(f),
  removeEventListener: (_: string, f: () => void) => width.changed.delete(f),
}));

const games: Array<{ parent: HTMLElement; destroy: ReturnType<typeof vi.fn> }> = [];
vi.mock('@/office/game', () => ({
  startGame: (parent: HTMLElement) => {
    const game = { parent, setTheme: vi.fn(), setStill: vi.fn(), destroy: vi.fn() };
    games.push(game);
    return game;
  },
}));

const { default: OfficeView } = await import('@/views/OfficeView.vue');

async function resize(wide: boolean) {
  width.wide = wide;
  width.changed.forEach(f => f());
  await flushPromises();
}
const running = () => games.filter(g => g.destroy.mock.calls.length === 0);

describe('OfficeView', () => {
  beforeEach(() => {
    games.length = 0;
    width.wide = true;
    width.changed.clear();
  });

  it('starts the game again when the window is wide again', async () => {
    const view = mount(OfficeView);
    await flushPromises();
    expect(running()).toHaveLength(1);
    await resize(false);
    expect(running()).toHaveLength(0);
    expect(view.text()).toContain('1024 pixels');
    await resize(true);
    expect(running()).toHaveLength(1);
    expect(running()[0]!.parent).toBe(view.get('.stage').element);
    view.unmount();
    expect(running()).toHaveLength(0);
  });

  it('starts when a narrow window becomes wide', async () => {
    width.wide = false;
    mount(OfficeView);
    await flushPromises();
    expect(games).toHaveLength(0);
    await resize(true);
    expect(running()).toHaveLength(1);
  });

  it('starts nothing when left while the game loads', async () => {
    const view = mount(OfficeView);
    view.unmount();
    await flushPromises();
    expect(games).toHaveLength(0);
  });
});
