import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { along, drawOrder, facing, fitZoom, fromTiled, route, sprite, toScreen } from '@/office/iso';
import {
  BODY,
  MATERIALS,
  OUTFITS,
  PALETTES,
  bodyKey,
  hexToRgb,
  materialKey,
  outfitColors,
  recolor,
  sceneColors,
} from '@/office/palette';
import { ROOMS } from '@/office/rooms';

describe('palette', () => {
  it('gives every shade of every material and body part its own key color', () => {
    const keys = [
      ...MATERIALS.flatMap(m => [0, 1, 2, 3].map(s => materialKey(m, s).join())),
      ...BODY.flatMap(p => [0, 1, 2, 3].map(s => bodyKey(p, s).join())),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every(k => k.split(',').every(n => Number(n) >= 0 && Number(n) <= 255))).toBe(true);
  });

  it('has a full ramp for every material in every theme', () => {
    for (const palette of Object.values(PALETTES)) {
      for (const m of MATERIALS) {
        expect(palette.ramps[m]).toHaveLength(4);
        expect(palette.ramps[m].every(c => /^#[0-9a-f]{6}$/i.test(c))).toBe(true);
      }
    }
  });

  it('recolors key pixels for the theme and leaves the rest', () => {
    const floor = materialKey('floor', 2);
    const pixels = new Uint8ClampedArray([
      ...floor, 255,
      ...floor, 0, // transparent: kept
      10, 20, 30, 255, // not a key color: kept
    ]);
    expect(recolor(pixels, sceneColors('retro-light'))).toBe(1);
    expect([...pixels.slice(0, 3)]).toEqual([...hexToRgb(PALETTES['retro-light'].ramps.floor[2])]);
    expect([...pixels.slice(4, 7)]).toEqual([...floor]);
    expect([...pixels.slice(8, 11)]).toEqual([10, 20, 30]);
  });

  it('dresses characters per outfit, apart from the room', () => {
    const shirt = bodyKey('shirt', 2);
    const a = new Uint8ClampedArray([...shirt, 255]);
    const b = new Uint8ClampedArray([...shirt, 255]);
    recolor(a, outfitColors(OUTFITS[0]!));
    recolor(b, outfitColors(OUTFITS[1]!));
    expect([...a]).not.toEqual([...b]);
    // Scene colors don't touch body parts
    expect(recolor(new Uint8ClampedArray([...shirt, 255]), sceneColors('cyber-dark'))).toBe(0);
  });
});

describe('iso', () => {
  const grid = { tileWidth: 64, tileHeight: 32, originX: 288, originY: 100 };

  it('puts tile space on screen at 2:1', () => {
    expect(toScreen(grid, 0, 0)).toEqual({ x: 288, y: 100 });
    expect(toScreen(grid, 1, 0)).toEqual({ x: 320, y: 116 });
    expect(toScreen(grid, 0, 1)).toEqual({ x: 256, y: 116 });
    expect(toScreen(grid, 1.5, 1.5)).toEqual({ x: 288, y: 148 });
    expect(fromTiled(grid, 96, 48)).toEqual({ x: 3, y: 1.5 });
  });

  it('faces four ways, two of them mirrored', () => {
    expect(facing(1, 0)).toBe('se');
    expect(facing(-1, 0)).toBe('nw');
    expect(facing(0, 1)).toBe('sw');
    expect(facing(0, -1)).toBe('ne');
    expect(sprite('sw')).toEqual({ drawn: 'se', flip: true });
    expect(sprite('ne')).toEqual({ drawn: 'ne', flip: false });
  });

  it('walks a route to its end', () => {
    const r = route([
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 1 },
      { x: 0, y: 0 },
    ]);
    expect(r.length).toBeCloseTo(3 + Math.sqrt(5));
    expect(along(r, 1)).toMatchObject({ x: 1, y: 0, facing: 'se' });
    expect(along(r, 2.5)).toMatchObject({ x: 2, y: 0.5, facing: 'sw' });
    expect(along(r, r.length + 1)).toMatchObject({ x: 0, y: 0 });
    expect(along(route([{ x: 4, y: 5 }]), 3)).toMatchObject({ x: 4, y: 5 });
  });

  it('zooms by whole steps, one more when little is cut off', () => {
    expect(fitZoom(1200, 955, 704, 452)).toBe(2); // 1.7: crops about 15%
    expect(fitZoom(800, 600, 704, 452)).toBe(1); // 1.14
    expect(fitZoom(3000, 2000, 704, 452)).toBe(4);
    expect(fitZoom(100, 100, 704, 452)).toBe(1);
  });
});

describe('drawOrder', () => {
  const at = (x: number, y: number) => ({ x, y, w: 0, d: 0 });
  const inFront = (figure: [number, number], piece: { x: number; y: number; w: number; d: number }) => {
    const [a, b] = drawOrder([at(...figure), piece]);
    return a! > b!;
  };
  const table = { x: 8, y: 5, w: 2, d: 2 };

  it('draws a figure over what it stands in front of, also beside its far end', () => {
    expect(inFront([10.5, 5.1], table)).toBe(true);
    expect(inFront([8.1, 7.5], table)).toBe(true);
    expect(inFront([11, 8], table)).toBe(true);
    expect(inFront([9.9, 4.5], table)).toBe(false);
    expect(inFront([7.5, 6.9], table)).toBe(false);
  });

  it('keeps a figure between two pieces between them', () => {
    // Its front corner is further down the screen than the near piece's
    const long = { x: 0, y: 0, w: 1, d: 9 };
    const near = { x: 2, y: 0, w: 1, d: 1 };
    const [figure, back, front] = drawOrder([at(1.5, 0.5), long, near]);
    expect(back!).toBeLessThan(figure!);
    expect(figure!).toBeLessThan(front!);
  });
});

describe('the placeholder maps', () => {
  const read = (file: string) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../public/office', file), 'utf8'));

  it('has one for each kind of floor', () => {
    const kinds = ['project', ...ROOMS.map(r => r.kind)];
    expect(kinds.filter(kind => !fs.existsSync(path.join(import.meta.dirname, `../public/office/maps/${kind}.tmj`)))).toEqual([]);
  });

  it.each(['project', 'project-16', 'project-22', 'lobby', 'penthouse', 'lounge', 'roof'])('have nobody standing in the furniture or off the floor: %s', name => {
    const { frames } = read('sprites/furniture.json');
    const map = read(`maps/${name}.tmj`);
    const objects = map.layers.find((l: { name: string }) => l.name === 'objects').objects as Array<{
      name: string; type: string; x: number; y: number;
      properties: Array<{ name: string; value: unknown }>;
    }>;
    const tile = map.tileheight as number;
    const at = (o: { x: number; y: number }) => ({ x: o.x / tile, y: o.y / tile });
    const pieces = objects
      .filter(o => o.type === 'furniture' || o.type === 'seat')
      .map(o => ({ name: o.name, ...at(o), ...frames[String(o.properties.find(p => p.name === 'sprite')?.value)].footprint }));
    const hits = objects
      // Those on a sofa are in the furniture
      .filter(o => o.type === 'place' && !o.properties.some(p => p.value === 'sit'))
      .map(at)
      .flatMap(({ x, y }) => [
        ...pieces.filter(p => x > p.x && x < p.x + p.w && y > p.y && y < p.y + p.d).map(p => `${x},${y}: ${p.name}`),
        ...(x > 0 && y > 0 && x < map.width && y < map.height ? [] : [`${x},${y}: outside`]),
      ]);
    expect(hits).toEqual([]);
  });
});
