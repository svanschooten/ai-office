import { describe, expect, it, vi } from 'vitest';
import { applyDrawLess, renderingOptions } from '@/office/game/rendering';

describe('building rendering', () => {
  it('limits Draw less to 15 fps and keeps the canvas at CSS-pixel sharpness on high-density screens', () => {
    expect(renderingOptions(true, 800, 600)).toEqual({ fps: { limit: 15 }, width: 800, height: 600 });
    expect(renderingOptions(false, 800, 600)).toEqual({ fps: { limit: 0 }, width: 800, height: 600 });
  });
  it('changes the frame rate immediately without resizing the canvas', () => {
    const setFPSLimit = vi.fn();
    applyDrawLess({ setFPSLimit }, true);
    applyDrawLess({ setFPSLimit }, false);
    expect(setFPSLimit.mock.calls).toEqual([[15], [0]]);
  });
});
