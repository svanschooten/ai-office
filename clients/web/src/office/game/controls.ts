/** Looking around with the mouse, the same way in every scene. */
import Phaser from 'phaser';
import type { Wheel } from '../wheel';

/** A press that moves further than this, in pixels, is a drag and not a click. */
const DRAG = 6;

export interface Controls {
  /**
   * Whether letting go of something in the drawing is a click on it. Phaser
   * hears the whole window: a press on a panel or dialog over the drawing
   * reaches what lies under it too.
   */
  clicked(pointer: Phaser.Input.Pointer): boolean;
}

export interface Moves {
  /** The wheel turned by a notch, with Ctrl or Cmd (or a pinch) when `zoom`. */
  wheel: (up: boolean, zoom: boolean) => void;
  /** The camera was dragged. */
  moved: () => void;
}

export function controls(scene: Phaser.Scene, wheel: Wheel, moves: Moves): Controls {
  const camera = scene.cameras.main;
  const { canvas } = scene.game;
  let dragged = false;
  scene.input.on('wheel', (p: Phaser.Input.Pointer, _over: unknown, _dx: number, deltaY: number) => {
    const { deltaMode, ctrlKey, metaKey } = p.event as unknown as WheelEvent;
    const zoom = ctrlKey || metaKey;
    const step = wheel.turn({ deltaY, deltaMode, zoom }, scene.game.loop.now);
    if (step !== undefined) moves.wheel(step === 'up', zoom);
  });
  scene.input.on('pointerdown', () => (dragged = false));
  scene.input.on('pointermove', (p: Phaser.Input.Pointer) => {
    if (!p.isDown || p.downElement !== canvas) return;
    dragged ||= p.getDistance() > DRAG;
    if (!dragged) return;
    camera.scrollX -= (p.x - p.prevPosition.x) / camera.zoom;
    camera.scrollY -= (p.y - p.prevPosition.y) / camera.zoom;
    moves.moved();
  });
  return { clicked: p => !dragged && p.downElement === canvas && p.upElement === canvas };
}

/** Call `resized` when the stage changes size, for as long as the scene runs. */
export function onResize(scene: Phaser.Scene, resized: () => void) {
  scene.scale.on(Phaser.Scale.Events.RESIZE, resized);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => scene.scale.off(Phaser.Scale.Events.RESIZE, resized));
}
