/**
 * One floor of the building from inside, drawn from a Tiled map, with the
 * people who are on it. The game holds no office state: it draws the view
 * it is given and reports clicks (design/GAME.md, "Structure").
 */
import Phaser from 'phaser';
import { drawOrder, fitZoom, fromTiled, sprite, toScreen, type Facing, type Footprint, type Grid } from '../iso';
import { OUTFITS, PALETTES, hexToRgb } from '../palette';
import { outfitOf, placePeople, type Place } from '../seats';
import { outfitTexture, type FurnitureJson } from './art';
import { controls, onResize, type Controls } from './controls';
import type { FloorView, GameState } from './state';

/** Room above the map for the walls, in pixels. */
const HEADROOM = 100;
/** How long someone at work leans in, and back, in milliseconds. */
const LEAN = 600;

interface Figure {
  body: Phaser.GameObjects.Sprite;
  place: Place;
  working: boolean;
}

type Property = { name: string; value: unknown };
const prop = (o: Phaser.Types.Tilemaps.TiledObject, name: string) =>
  (o.properties as Property[] | undefined)?.find(p => p.name === name)?.value;

export class FloorScene extends Phaser.Scene {
  private grid!: Grid;
  private places: Place[] = [];
  private figures = new Map<string, Figure>();
  /** What stands on the floor, to sort the people among. */
  private pieces: Array<{ image: Phaser.GameObjects.Image; footprint: Footprint }> = [];
  private mark!: Phaser.GameObjects.Graphics;
  private controls!: Controls;
  /** The user zoomed or looked around: a resize keeps their view. */
  private looked = false;
  private size = { width: 0, height: 0 };
  private time0 = 0;

  constructor(private readonly state: GameState) {
    super('floor');
  }

  create() {
    const { view } = this.state;
    if (view.kind !== 'floor') return;
    // The scene is used again for each floor
    this.places = [];
    this.figures = new Map();
    this.pieces = [];
    this.looked = false;

    const map = this.make.tilemap({ key: view.map });
    const floorSet = map.addTilesetImage('floor', 'floor');
    const wallSet = map.addTilesetImage('walls', 'walls');
    if (floorSet === null || wallSet === null) throw new Error('The map names tilesets the game does not have');
    // Tiled draws a tile taller than the grid up from the cell's bottom,
    // Phaser down from its top, and subtracts this offset: lift it by the
    // difference. (addTilesetImage ignores its offset for a tileset the
    // map already has.)
    wallSet.tileOffset.set(0, wallSet.tileHeight - map.tileHeight);

    // Tile space's top corner sits right of the left-most tile
    const left = (map.height * map.tileWidth) / 2;
    map.createLayer('floor', floorSet, left - map.tileWidth / 2, HEADROOM)?.setDepth(0);
    const walls = map.createLayer('walls', wallSet, left - map.tileWidth / 2, HEADROOM, false);
    // Wall tiles are four rows tall: draw those just off screen too
    (walls as Phaser.Tilemaps.TilemapLayer | null)?.setDepth(1).setCullPadding(2, 6);
    this.grid = { tileWidth: map.tileWidth, tileHeight: map.tileHeight, originX: left, originY: HEADROOM };
    this.size = {
      width: ((map.width + map.height) * map.tileWidth) / 2,
      height: ((map.width + map.height) * map.tileHeight) / 2 + HEADROOM,
    };

    for (const o of map.getObjectLayer('objects')?.objects ?? []) {
      const at = fromTiled(this.grid, o.x ?? 0, o.y ?? 0);
      if (o.type === 'furniture' || o.type === 'seat') this.put(o, at.x, at.y);
      else if (o.type === 'place') {
        const kind = o.name === 'manager' ? 'manager' : 'worker';
        this.places.push({ ...at, kind, facing: (prop(o, 'facing') ?? 'se') as Facing });
      }
    }
    this.mark = this.add.graphics().setDepth(5);

    const camera = this.cameras.main;
    camera.setBackgroundColor(PALETTES[this.state.theme].background);
    this.fit();
    onResize(this, () => {
      const { x, y } = camera.midPoint;
      if (this.looked) camera.centerOn(x, y);
      else this.fit();
    });
    this.controls = controls(this, this.state.wheel, {
      wheel: (up, zoom) => {
        if (!zoom) this.state.report.onStep(up);
        else if (!up && camera.zoom <= 1) this.state.report.onOut();
        else {
          this.looked = true;
          camera.setZoom(Phaser.Math.Clamp(camera.zoom + (up ? 1 : -1), 1, 4));
        }
      },
      moved: () => (this.looked = true),
    });
    this.refresh();
  }

  /** Bring the people up to date with the state. */
  refresh() {
    const { view } = this.state;
    if (view.kind !== 'floor') return;
    this.seat(view);
    this.point(view.marked);
  }

  override update(_time: number, delta: number) {
    this.time0 += delta;
    const beat = Math.floor(this.time0 / LEAN);
    let i = 0;
    for (const { body, place, working } of this.figures.values()) {
      const { y } = toScreen(this.grid, place.x, place.y);
      // Not all in step
      const lean = working && !this.state.still && (beat + i++) % 2 === 1 ? 1 : 0;
      body.setY(Math.round(y) + lean);
    }
  }

  private seat({ id: floor, people }: FloorView) {
    const placed = placePeople(people, this.places, this.state.seats.get(floor));
    this.state.seats.set(floor, placed);
    for (const [id, figure] of this.figures) {
      if (placed.has(id)) continue;
      figure.body.destroy();
      this.figures.delete(id);
    }
    for (const person of people) {
      const place = this.places[placed.get(person.id) ?? -1];
      if (place === undefined) continue;
      let figure = this.figures.get(person.id);
      if (figure === undefined) {
        figure = { body: this.figure(person.id), place, working: false };
        this.figures.set(person.id, figure);
      }
      figure.place = place;
      figure.working = person.status === 'working';
      const at = toScreen(this.grid, place.x, place.y);
      const { drawn, flip } = sprite(place.facing);
      figure.body.setPosition(Math.round(at.x), Math.round(at.y)).setFlipX(flip).play(`idle-${drawn}`);
    }
    const figures = [...this.figures.values()];
    const order = drawOrder([
      ...this.pieces.map(p => p.footprint),
      ...figures.map(({ place }) => ({ x: place.x, y: place.y, w: 0, d: 0 })),
    ]);
    [...this.pieces.map(p => p.image), ...figures.map(f => f.body)].forEach((thing, i) =>
      thing.setDepth(10 + order[i]!)
    );
  }

  private figure(id: string) {
    const key = outfitTexture(outfitOf(id, OUTFITS.length));
    const body = this.add.sprite(0, 0, key, '0').setOrigin(0.5, 62 / 64);
    this.anims.createFromAseprite(key, undefined, body);
    body.setInteractive({ pixelPerfect: true, useHandCursor: true });
    body.on('pointerup', () => {
      if (!this.controls.dragged) this.state.report.onPerson(id);
    });
    return body;
  }

  /** A ring on the floor under whoever is marked. */
  private point(id: string | undefined) {
    this.mark.clear();
    const figure = id === undefined ? undefined : this.figures.get(id);
    if (figure === undefined) return;
    const { x, y } = toScreen(this.grid, figure.place.x, figure.place.y);
    const [r, g, b] = hexToRgb(PALETTES[this.state.theme].ramps.post[2]);
    this.mark.lineStyle(2, Phaser.Display.Color.GetColor(r, g, b)).strokeEllipse(x, y, 40, 20);
  }

  /** A piece of furniture: its frame's anchor is its footprint's top corner. */
  private put(o: Phaser.Types.Tilemaps.TiledObject, tx: number, ty: number) {
    const frame = String(prop(o, 'sprite') ?? o.name);
    const meta = (this.cache.json.get('furniture-meta') as FurnitureJson | undefined)?.frames[frame]?.footprint;
    const screen = toScreen(this.grid, tx, ty);
    const piece = this.add.image(screen.x, screen.y, 'furniture', frame);
    // On the wall, behind everything; the rest is sorted with the people
    if (frame === 'whiteboard') piece.setDepth(2);
    else this.pieces.push({ image: piece, footprint: { x: tx, y: ty, w: meta?.w ?? 1, d: meta?.d ?? 1 } });
    const opens = prop(o, 'opens');
    if (typeof opens === 'string') {
      piece.setInteractive({ pixelPerfect: true, useHandCursor: true });
      piece.on('pointerup', () => {
        if (!this.controls.dragged) this.state.report.onOpen(opens, o.name);
      });
    }
  }

  /** The whole floor in view, at a whole zoom, so pixels stay square. */
  private fit() {
    const camera = this.cameras.main;
    const zoom = fitZoom(this.scale.width, this.scale.height, this.size.width + 32, this.size.height + 16);
    camera.setZoom(zoom);
    camera.centerOn(this.size.width / 2, this.size.height / 2);
  }
}
