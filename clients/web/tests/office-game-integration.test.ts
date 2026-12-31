/* eslint-disable @typescript-eslint/no-explicit-any -- stands in for Phaser, and looks at private parts of the scenes */
import { afterEach, describe, expect, it, vi } from 'vitest';

// Keep startGame and its live wiring real; replace Phaser's renderer and scenes.
const mocks = vi.hoisted(() => {
  const games: any[] = [];
  class Scene {
    sys: any;
    state: any;
    refresh = vi.fn();
    setStill = vi.fn();
    react = vi.fn();
    carry = vi.fn();
    overview = vi.fn();
    constructor(state: any, key: string) {
      this.state = state;
      this.sys = { settings: { key }, isActive: () => this.active };
    }
    active = false;
  }
  class Building extends Scene { constructor(state: any) { super(state, 'building'); } }
  class Floor extends Scene { constructor(state: any) { super(state, 'floor'); } }
  class Boot { constructor(_base: string, _theme: unknown, public ready: () => void) {} }
  class Game {
    loop = { setFPSLimit: vi.fn() };
    scene: any;
    canvas: HTMLCanvasElement;
    pause = vi.fn();
    resume = vi.fn();
    destroy = vi.fn();
    constructor(public config: any) {
      this.canvas = document.createElement('canvas');
      this.canvas.width = config.scale.width;
      this.canvas.height = config.scale.height;
      this.canvas.style.width = `${config.scale.width}px`;
      this.canvas.style.height = `${config.scale.height}px`;
      config.parent.appendChild(this.canvas);
      this.scene = {
        stop: vi.fn((key: string) => { config.scene.find((s: any) => s.sys?.settings.key === key).active = false; }),
        start: vi.fn((key: string) => { config.scene.find((s: any) => s.sys?.settings.key === key).active = true; }),
      };
      games.push(this);
    }
  }
  return { games, Building, Floor, Boot, Game };
});

vi.mock('phaser', () => ({ default: { AUTO: 0, Scale: { RESIZE: 42 }, Game: mocks.Game } }));
vi.mock('@/office/game/art', () => ({ BootScene: mocks.Boot, paint: vi.fn() }));
vi.mock('@/office/game/building-scene', () => ({ BuildingScene: mocks.Building }));
vi.mock('@/office/game/floor-scene', () => ({ FloorScene: mocks.Floor, mapOf: () => 'lobby' }));

import { startGame } from '@/office/game';

afterEach(() => { document.body.innerHTML = ''; vi.unstubAllGlobals(); mocks.games.length = 0; });

describe('startGame Draw less integration', () => {
  it.each([false, true])('uses CSS pixels and the correct initial fps when Draw less is %s, then switches live', drawLess => {
    vi.stubGlobal('devicePixelRatio', 3);
    const parent = document.createElement('div');
    Object.defineProperties(parent, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
    document.body.appendChild(parent);
    const building = { kind: 'building', storeys: [], marked: undefined } as const;
    const floor = { kind: 'floor', id: 'lobby', map: 'lobby', people: [], away: [], meeting: false, work: undefined, signs: undefined, dark: false, marked: undefined } as const;
    const report = { onFloor: vi.fn(), onHover: vi.fn(), onLabels: vi.fn(), onPerson: vi.fn(), onPoint: vi.fn(), onOpen: vi.fn(), onSay: vi.fn(), onSeats: vi.fn(), onStep: vi.fn(), onOut: vi.fn(), onFail: vi.fn() };
    const office = startGame(parent, { ...report, theme: 'retro-light', drawLess, view: building, seats: new Map(), base: '/' });
    const game = mocks.games.at(-1)!;
    const [boot, exterior, interior] = game.config.scene;
    expect(game.config.fps).toEqual({ limit: drawLess ? 15 : 0 });
    expect(game.config.pixelArt).toBe(true);
    expect(game.config.scale).toEqual({ mode: 42, width: 800, height: 600 });
    expect([game.canvas.width, game.canvas.height, game.canvas.style.width, game.canvas.style.height]).toEqual([800, 600, '800px', '600px']);
    boot.ready();
    expect(exterior.active).toBe(true);
    office.setDrawLess(!drawLess);
    expect(game.loop.setFPSLimit).toHaveBeenLastCalledWith(drawLess ? 0 : 15);
    expect(exterior.state.still).toBe(!drawLess);
    office.show(floor);
    expect(interior.active).toBe(true);
    office.setDrawLess(drawLess);
    expect(game.loop.setFPSLimit).toHaveBeenLastCalledWith(drawLess ? 15 : 0);
    expect(interior.state.still).toBe(drawLess);
    expect(interior.setStill).toHaveBeenLastCalledWith(drawLess);
    expect([game.canvas.width, game.canvas.height, game.canvas.style.width, game.canvas.style.height]).toEqual([800, 600, '800px', '600px']);
    office.show(building);
    office.show(floor);
    expect(interior.active).toBe(true);
    office.destroy();
    expect(game.destroy).toHaveBeenCalledWith(true);
  });
});
