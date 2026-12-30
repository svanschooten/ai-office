import { describe, expect, it, vi } from 'vitest';
import { pauseWhenHidden } from '@/office/game/visibility';

describe('office visibility', () => {
  it('pauses while hidden, resumes when visible, and removes its listener', () => {
    const page = new EventTarget() as EventTarget & { hidden: boolean };
    page.hidden = true;
    const game = { pause: vi.fn(), resume: vi.fn() };
    const dispose = pauseWhenHidden(page, game);
    expect(game.pause).toHaveBeenCalledTimes(1);
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(game.resume).toHaveBeenCalledTimes(1);
    page.hidden = true;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(game.pause).toHaveBeenCalledTimes(2);
    dispose();
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(game.resume).toHaveBeenCalledTimes(1);
  });

  it('does not pause a page initially visible', () => {
    const page = new EventTarget() as EventTarget & { hidden: boolean };
    page.hidden = false;
    const game = { pause: vi.fn(), resume: vi.fn() };
    const dispose = pauseWhenHidden(page, game);
    expect(game.pause).not.toHaveBeenCalled();
    expect(game.resume).not.toHaveBeenCalled();
    dispose();
  });
});
