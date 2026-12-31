/** CSS pixels, not device pixels: pixel art remains sharp without a high-DPI framebuffer. */
export function renderingOptions(drawLess: boolean, width: number, height: number) {
  return { fps: { limit: drawLess ? 15 : 0 }, width, height };
}

/** Phaser can change its limiter without restarting the game or changing its canvas. */
export function applyDrawLess(loop: { setFPSLimit: (limit: number) => unknown }, drawLess: boolean): void {
  loop.setFPSLimit(drawLess ? 15 : 0);
}
