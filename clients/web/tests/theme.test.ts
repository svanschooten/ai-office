import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const shown = () => document.documentElement.dataset['mode'];

describe('the mode by the clock', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('is light from 7:00 to 19:00, and changes when it is time', async () => {
    vi.setSystemTime(new Date(2026, 0, 31, 18, 59));
    const { setMode, theme } = await import('@/lib/theme');
    setMode('cycle');
    expect([theme.chosen, shown()]).toEqual(['cycle', 'light']);
    vi.advanceTimersByTime(60_000);
    expect(shown()).toBe('dark');
    // Into the next month
    vi.advanceTimersByTime(12 * 3_600_000 - 1);
    expect(shown()).toBe('dark');
    vi.advanceTimersByTime(1);
    expect(shown()).toBe('light');
    // Picked by hand, the clock no longer matters
    setMode('light');
    vi.advanceTimersByTime(24 * 3_600_000);
    expect(shown()).toBe('light');
  });

  it('is remembered, and right after the computer slept', async () => {
    localStorage.setItem('aio.mode', 'cycle');
    vi.setSystemTime(new Date(2026, 5, 1, 3, 0));
    const { theme } = await import('@/lib/theme');
    expect([theme.chosen, theme.mode]).toEqual(['cycle', 'dark']);
    vi.setSystemTime(new Date(2026, 5, 1, 9, 0));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(theme.mode).toBe('light');
    // With the page in view all along
    vi.setSystemTime(new Date(2026, 5, 1, 21, 0));
    vi.advanceTimersByTime(60_000);
    expect(theme.mode).toBe('dark');
  });
});
