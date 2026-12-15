/**
 * Turns of the mouse wheel as steps. A trackpad sends many small turns and
 * goes on after the fingers are gone, so a step takes some turning and is
 * followed by a rest. One for the whole game: a step to another floor
 * starts a new scene, and the rest has to outlast it. Pure.
 */

/** How far the wheel turns for one step, in pixels. */
const NOTCH = 60;
/** How long nothing counts after a step, in milliseconds. */
const REST = 350;

export interface Turn {
  deltaY: number;
  /** 0 when `deltaY` is in pixels; Firefox may count in lines. */
  deltaMode: number;
  /** With Ctrl or Cmd, or a pinch, which comes in small numbers. */
  zoom: boolean;
}

export class Wheel {
  private turned = 0;
  private last = -Infinity;

  /** The step this turn completes at `now`, if it does. */
  turn({ deltaY, deltaMode, zoom }: Turn, now: number): 'up' | 'down' | undefined {
    if (deltaY === 0 || now - this.last < REST) return undefined;
    // Turned back: start counting again
    if (Math.sign(deltaY) !== Math.sign(this.turned)) this.turned = 0;
    this.turned += deltaMode === 0 ? deltaY * (zoom ? 8 : 1) : deltaY * 40;
    if (Math.abs(this.turned) < NOTCH) return undefined;
    const step = this.turned < 0 ? 'up' : 'down';
    this.turned = 0;
    this.last = now;
    return step;
  }
}
