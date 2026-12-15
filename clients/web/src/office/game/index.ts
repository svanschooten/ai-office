/**
 * The building's game, loaded only by the office view: Phaser stays out of
 * the rest of the app's bundle.
 */
import Phaser from 'phaser';
import type { ThemeName } from '../palette';
import { PALETTES } from '../palette';
import { FloorScene, type FloorOptions } from './floor-scene';

export interface OfficeGame {
  setTheme(theme: ThemeName): void;
  setStill(still: boolean): void;
  destroy(): void;
}

export function startGame(parent: HTMLElement, options: FloorOptions): OfficeGame {
  const scene = new FloorScene(options);
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    backgroundColor: PALETTES[options.theme].background,
    pixelArt: true,
    banner: false,
    audio: { noAudio: true },
    // The page's CSP allows images from itself and data: URLs, not the
    // blob: URLs the loader makes by default
    loader: { imageLoadType: 'HTMLImageElement' },
    scale: {
      mode: Phaser.Scale.RESIZE,
      width: parent.clientWidth,
      height: parent.clientHeight,
    },
    scene,
  });
  return {
    setTheme: theme => scene.setTheme(theme),
    setStill: still => scene.setStill(still),
    destroy: () => game.destroy(true),
  };
}
