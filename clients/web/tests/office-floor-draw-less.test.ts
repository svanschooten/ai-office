/* eslint-disable @typescript-eslint/no-explicit-any -- stands in for Phaser, and looks at private parts of the scenes */
import { describe, expect, it, vi } from 'vitest';

vi.mock('phaser', () => ({ default: { Scene: class {} } }));
import { FloorScene } from '@/office/game/floor-scene';

function harness(still: boolean) {
  const state = { still, view: { kind: 'floor', id: 'lobby', map: 'lobby', people: [], away: [], meeting: false }, report: { onLabels: vi.fn(), onPerson: vi.fn(), onPoint: vi.fn(), onSay: vi.fn(), onSeats: vi.fn() }, seats: new Map(), theme: 'light' };
  const scene = new FloorScene(state as never) as any;
  const objects: any[] = [];
  const image = () => {
    const o: any = { x: 0, y: 0, visible: true, handlers: {} };
    for (const method of ['setOrigin', 'setDepth', 'setFrame', 'setFlipX', 'setInteractive', 'play', 'stop']) o[method] = vi.fn(() => o);
    o.setPosition = vi.fn((x, y) => { o.x = x; o.y = y; return o; });
    o.setVisible = vi.fn(value => { o.visible = value; return o; });
    o.on = vi.fn((event, handler) => { o.handlers[event] = handler; return o; });
    o.destroy = vi.fn();
    objects.push(o);
    return o;
  };
  Object.assign(scene, {
    door: { x: 1, y: 1 }, entrance: { x: 5, y: 5 }, grid: { tileWidth: 64, tileHeight: 32, originX: 0, originY: 0 },
    add: { sprite: image, image }, anims: { createFromAseprite: vi.fn() },
    walkable: { path: (from: unknown, to: unknown) => [from, to] },
    controls: { clicked: () => true }, mark: { clear: vi.fn() },
    cameras: { main: { width: 800, height: 600, zoom: 1, scrollX: 0, scrollY: 0 } },
    tweens: { getTweens: () => [] },
  });
  return { scene, state, objects };
}

describe('Draw less lobby events', () => {
  const reaction = { kind: 'pass', who: 'w9', name: 'Worker', position: 'tester', way: 'in' } as const;

  it('does not draw arrivals or departures while still', () => {
    const { scene, objects } = harness(true);
    scene.react(reaction);
    scene.react({ ...reaction, who: 'w10', way: 'out' });
    expect(objects).toHaveLength(0);
    expect(scene.figures.size).toBe(0);
  });

  it('walks with Draw less off and removes a passer immediately when switched on', () => {
    const { scene, state, objects } = harness(false);
    scene.react(reaction);
    expect(scene.figures.size).toBe(1);
    scene.update(0, 100);
    expect(objects[0].play).toHaveBeenCalledWith(expect.objectContaining({ key: expect.stringMatching(/^walk-/) }), true);
    expect(scene.figures.get('w9').trip.gone).toBeGreaterThan(0);
    state.still = true;
    scene.show = vi.fn(); scene.signs = vi.fn(); scene.night = { setVisible: vi.fn() };
    scene.setStill(true);
    expect(objects[0].destroy).toHaveBeenCalledOnce();
    expect(scene.figures.size).toBe(0);
    expect(state.report.onLabels.mock.lastCall?.[0]).toEqual([]);
  });
});
