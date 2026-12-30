/** Phaser's visibility handler records pause time, but does not stop rendering. */
export function pauseWhenHidden(page: EventTarget & { readonly hidden: boolean }, game: { pause(): void; resume(): void }): () => void {
  const change = () => {
    if (page.hidden) game.pause();
    else game.resume();
  };
  page.addEventListener('visibilitychange', change);
  if (page.hidden) game.pause();
  return () => page.removeEventListener('visibilitychange', change);
}
