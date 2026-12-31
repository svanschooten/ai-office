import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('Draw less preference', () => {
  let matches = false;
  let change: (() => void) | undefined;
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    matches = false;
    change = undefined;
    vi.stubGlobal('matchMedia', () => ({
      get matches() { return matches; },
      addEventListener: (_: string, fn: () => void) => { change = fn; },
    }));
  });

  it('defaults off and follows system motion until explicitly chosen', async () => {
    const { drawLess, setDrawLess } = await import('@/office/view-options');
    expect(drawLess.value).toBe(false);
    matches = true;
    change?.();
    expect(drawLess.value).toBe(true);
    setDrawLess(false);
    expect(localStorage.getItem('aio.office.draw-less')).toBe('off');
    matches = false;
    change?.();
    matches = true;
    change?.();
    expect(drawLess.value).toBe(false);
    vi.resetModules();
    const reopened = await import('@/office/view-options');
    expect(reopened.drawLess.value).toBe(false);
    reopened.setDrawLess(true);
    expect(localStorage.getItem('aio.office.draw-less')).toBe('on');
    vi.resetModules();
    expect((await import('@/office/view-options')).drawLess.value).toBe(true);
  });

  it('follows the system for an invalid saved choice', async () => {
    localStorage.setItem('aio.office.draw-less', 'invalid');
    matches = true;
    expect((await import('@/office/view-options')).drawLess.value).toBe(true);
  });
});
