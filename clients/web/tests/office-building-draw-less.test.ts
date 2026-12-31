/* eslint-disable @typescript-eslint/no-explicit-any -- stands in for Phaser, and looks at private parts of the scenes */
import { describe, expect, it, vi } from 'vitest';

// The real building scene uses static images, even while the floor scene animates.
vi.mock('phaser', () => ({ default: { Scene: class { update() {} } } }));
import { BuildingScene } from '@/office/game/building-scene';

describe('Draw less whole building', () => {
  it('keeps the exterior still while preserving floor state and clicks', () => {
    const onFloor = vi.fn();
    const state = {
      still: false, theme: 'retro-light',
      view: { kind: 'building', marked: undefined, storeys: [
        { id: 'roof', look: 'roof', access: 'open', lights: ['idle'] },
        { id: 'project', look: 'storey', access: 'open', lights: ['working', 'waiting'] },
      ] },
      report: { onFloor, onHover: vi.fn(), onLabels: vi.fn() },
    };
    const scene = new BuildingScene(state as never) as any;
    const images: any[] = [];
    scene.add = { image: (x: number, y: number, texture: string, frame: string) => {
      const image: any = { x, y, texture, frame, handlers: {} };
      image.setVisible = vi.fn(() => image);
      image.setPosition = vi.fn(() => image);
      image.setInteractive = vi.fn(() => image);
      image.on = vi.fn((event, handler) => { image.handlers[event] = handler; return image; });
      image.destroy = vi.fn();
      images.push(image);
      return image;
    } };
    scene.controls = { clicked: () => true };
    scene.cameras = { main: { width: 800, height: 600, zoom: 1, scrollX: 0, scrollY: 0 } };
    scene.looked = true;
    scene.refresh();
    expect(images.map(image => image.frame)).toEqual(expect.arrayContaining(['roof-person', 'window-front-working', 'window-front-waiting']));
    const before = images.map(({ x, y, frame }) => ({ x, y, frame }));
    state.still = true;
    scene.refresh();
    scene.update(1000, 1000);
    scene.update(2000, 1000);
    expect(images.map(({ x, y, frame }) => ({ x, y, frame }))).toEqual(before);
    images.find(image => image.frame === 'storey').handlers.pointerup({});
    expect(onFloor).toHaveBeenCalledWith('project');
    state.still = false;
    scene.refresh();
    expect(images.map(({ x, y, frame }) => ({ x, y, frame }))).toEqual(before);
  });
});
