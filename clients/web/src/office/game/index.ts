/**
 * The building's game, loaded only by the office view: Phaser stays out of
 * the rest of the app's bundle.
 */
import Phaser from 'phaser';
import type { Reaction } from '../behaviour';
import type { ThemeName } from '../palette';
import { PALETTES } from '../palette';
import { BootScene, paint } from './art';
import { BuildingScene } from './building-scene';
import type { Seating } from '../seats';
import { FloorScene, mapOf } from './floor-scene';
import { Wheel } from '../wheel';
import { applyDrawLess, renderingOptions } from './rendering';
import { pauseWhenHidden } from './visibility';
import type { GameState, Reports, View } from './state';

export type { LabelPlace, View } from './state';

export interface GameOptions extends Reports {
  theme: ThemeName;
  drawLess: boolean;
  view: View;
  /** Who had which place before. */
  seats: ReadonlyMap<string, Seating>;
  /** Where public/office is served. */
  base: string;
}

export interface OfficeGame {
  /** Show the building, or a floor; the same one again is brought up to date. */
  show(view: View): void;
  /** Fit the whole building to the view again; nothing on a floor. */
  overview(): void;
  /** Show what just happened on the floor shown. */
  react(reaction: Reaction): void;
  setTheme(theme: ThemeName): void;
  setDrawLess(drawLess: boolean): void;
  destroy(): void;
}

/** What makes a view another scene, rather than news about the one shown. */
const sceneOf = (state: GameState) =>
  state.view.kind === 'building' ? 'building' : `floor ${mapOf(state)} ${state.view.id}`;

export function startGame(parent: HTMLElement, options: GameOptions): OfficeGame {
  const state: GameState = {
    theme: options.theme,
    still: options.drawLess,
    view: options.view,
    report: options,
    wheel: new Wheel(),
    seats: new Map(options.seats),
  };
  const building = new BuildingScene(state);
  const floor = new FloorScene(state);
  let shown: string | undefined;
  let shownFloor: string | undefined;
  let ready = false;

  const show = () => {
    const scene = state.view.kind === 'building' ? building : floor;
    const next = sceneOf(state);
    if (next === shown) {
      // One that still has to start reads the state when it does
      if (scene.sys.isActive()) scene.refresh();
      return;
    }
    // The same floor with more desks or fewer: people and the view stay where they are
    if (state.view.kind === 'floor' && state.view.id === shownFloor) floor.carry();
    shown = next;
    shownFloor = state.view.kind === 'floor' ? state.view.id : undefined;
    game.scene.stop(scene === building ? 'floor' : 'building');
    game.scene.start(scene.sys.settings.key);
  };

  const boot = new BootScene(
    options.base,
    () => state.theme,
    () => {
      ready = true;
      show();
    },
    options.onFail
  );
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    backgroundColor: PALETTES[options.theme].background,
    pixelArt: true,
    fps: renderingOptions(options.drawLess, parent.clientWidth, parent.clientHeight).fps,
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
    // The first starts by itself
    scene: [boot, building, floor],
  });
  const stopVisibility = pauseWhenHidden(document, game);
  return {
    show: view => {
      state.view = view;
      if (ready) show();
    },
    overview: () => {
      if (ready && building.sys.isActive()) building.overview();
    },
    react: reaction => {
      if (ready && floor.sys.isActive()) floor.react(reaction);
    },
    setTheme: theme => {
      state.theme = theme;
      if (!ready) return;
      paint(game.textures, theme);
      for (const scene of [building, floor]) {
        if (!scene.sys.isActive()) continue;
        scene.cameras.main.setBackgroundColor(PALETTES[theme].background);
        scene.refresh();
      }
    },
    setDrawLess: drawLess => {
      state.still = drawLess;
      applyDrawLess(game.loop, drawLess);
      if (ready && floor.sys.isActive()) floor.setStill(drawLess);
    },
    destroy: () => {
      stopVisibility();
      game.destroy(true);
    },
  };
}
