/** Looking around with the mouse, the same way in every scene. */
import Phaser from 'phaser';

/** A press that moves further than this, in pixels, is a drag and not a click. */
const DRAG = 6;
/** How far the wheel turns for one step, and the rest after it: a trackpad sends many small turns. */
const NOTCH = 60;
const REST = 350;

export interface Controls {
  /** The press that is going on has become a drag. */
  readonly dragged: boolean;
}

export interface Moves {
  /** The wheel turned by a notch, with Ctrl or Cmd (or a pinch) when `zoom`. */
  wheel: (up: boolean, zoom: boolean) => void;
  /** The camera was dragged. */
  moved: () => void;
}

export function controls(scene: Phaser.Scene, moves: Moves): Controls {
  const camera = scene.cameras.main;
  const state = { dragged: false };
  let turned = 0;
  let last = 0;
  scene.input.on(
    'wheel',
    (p: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number) => {
      const event = p.event as unknown as WheelEvent;
      const now = scene.game.loop.now;
      if (dy === 0 || now - last < REST) return;
      // Turned back: start counting again
      if (Math.sign(dy) !== Math.sign(turned)) turned = 0;
      // Firefox may count in lines, and a pinch comes in small numbers
      const zoom = event.ctrlKey || event.metaKey;
      turned += event.deltaMode === 0 ? dy * (zoom ? 8 : 1) : dy * 40;
      if (Math.abs(turned) < NOTCH) return;
      const up = turned < 0;
      turned = 0;
      last = now;
      moves.wheel(up, zoom);
    }
  );
  scene.input.on('pointerdown', () => (state.dragged = false));
  scene.input.on('pointermove', (p: Phaser.Input.Pointer) => {
    if (!p.isDown) return;
    state.dragged ||= p.getDistance() > DRAG;
    if (!state.dragged) return;
    camera.scrollX -= (p.x - p.prevPosition.x) / camera.zoom;
    camera.scrollY -= (p.y - p.prevPosition.y) / camera.zoom;
    moves.moved();
  });
  return state;
}

/** Call `resized` when the stage changes size, for as long as the scene runs. */
export function onResize(scene: Phaser.Scene, resized: () => void) {
  scene.scale.on(Phaser.Scale.Events.RESIZE, resized);
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => scene.scale.off(Phaser.Scale.Events.RESIZE, resized));
}
