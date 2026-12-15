/**
 * One floor of the building from inside, drawn from a Tiled map, with the
 * people who are on it. The game holds no office state: it draws the view
 * it is given and reports clicks (design/GAME.md, "Structure").
 */
import Phaser from 'phaser';
import { drawOrder, fitZoom, fromTiled, sprite, toScreen, type Facing, type Footprint, type Grid, type Point } from '../iso';
import type { Person } from '../model';
import { OUTFITS, PALETTES, hexToRgb } from '../palette';
import { poseOf, type Pose } from '../poses';
import { outfitOf, placePeople, projectMap, type Place } from '../seats';
import { outfitTexture, type FurnitureJson } from './art';
import { controls, onResize, type Controls } from './controls';
import type { FloorView, GameState } from './state';

/** Room above the map for the walls, in pixels. */
const HEADROOM = 100;
/** How long someone standing at work leans in, and back, in milliseconds. */
const LEAN = 600;
/** How long a working one's lamp is lit, and dimmed: no faster than once a second. */
const BLINK = 1000;
/** How high a marker hangs over the floor: over a head, standing or seated. */
const OVERHEAD = { standing: 57, seated: 50 };
/** Notes across in a column of the whiteboard, and down. */
const NOTES = { across: 3, down: 4 };
/** Where finished work is stacked on its pallet: tiles, and pixels up. */
const STACK = [
  [0.04, 0.04, 2],
  [0.54, 0.04, 2],
  [0.04, 0.54, 2],
  [0.54, 0.54, 2],
  [0.06, 0.3, 12],
  [0.54, 0.26, 12],
] as const;

/** Images that stand in one footprint, from back to front. */
interface Group {
  images: ReadonlyArray<Phaser.GameObjects.Image | Phaser.GameObjects.Sprite>;
  footprint: Footprint;
}

interface Figure {
  body: Phaser.GameObjects.Sprite;
  marker: Phaser.GameObjects.Image;
  person: Person;
  place: Place;
  pose: Pose;
}

/** A desk's chair, with its back on either side, and the screen before it when that is on. */
interface Chair {
  seat: Phaser.GameObjects.Image;
  back: Phaser.GameObjects.Image;
  turned: Phaser.GameObjects.Image;
  screen: Phaser.GameObjects.Image;
  corner: Point;
}

type Property = { name: string; value: unknown };
const prop = (o: Phaser.Types.Tilemaps.TiledObject, name: string) =>
  (o.properties as Property[] | undefined)?.find(p => p.name === name)?.value;

/** The map of the floor shown: a project's grows with its team. */
export function mapOf({ view, seats }: GameState): string {
  if (view.kind !== 'floor') return 'room';
  return view.map === 'project' ? projectMap(view.people, seats.get(view.id)) : view.map;
}

export class FloorScene extends Phaser.Scene {
  private grid!: Grid;
  private places: Place[] = [];
  private figures = new Map<string, Figure>();
  /** By the number of its place. */
  private chairs = new Map<number, Chair>();
  /** What stands on the floor, to sort the people among. */
  private pieces: Group[] = [];
  private board: Point | undefined;
  private pallet: Point | undefined;
  /** The notes and boxes, and what they were drawn for. */
  private shown: FloorView['work'];
  private work: Phaser.GameObjects.Image[] = [];
  private stacked: Group | undefined;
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
    this.chairs = new Map();
    this.pieces = [];
    this.board = undefined;
    this.pallet = undefined;
    this.shown = undefined;
    this.work = [];
    this.stacked = undefined;
    this.looked = false;

    const map = this.make.tilemap({ key: mapOf(this.state) });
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
      const facing = (prop(o, 'facing') ?? 'se') as Facing;
      if (o.type === 'furniture') this.put(o, at.x, at.y);
      else if (o.type === 'place') {
        this.places.push({ ...at, kind: o.name === 'manager' ? 'manager' : 'worker', facing, seated: false });
      } else if (o.type === 'seat') {
        const { w, d } = this.footprint('chair');
        this.chairs.set(this.places.length, this.chair(at));
        this.places.push({ x: at.x + w / 2, y: at.y + d / 2, kind: 'worker', facing, seated: true });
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
      this.labels();
    });
    this.controls = controls(this, this.state.wheel, {
      wheel: (up, zoom) => {
        if (!zoom) this.state.report.onStep(up);
        else if (!up && camera.zoom <= 1) this.state.report.onOut();
        else {
          this.looked = true;
          camera.setZoom(Phaser.Math.Clamp(camera.zoom + (up ? 1 : -1), 1, 4));
          this.labels();
        }
      },
      moved: () => {
        this.looked = true;
        this.labels();
      },
    });
    this.refresh();
  }

  /** Bring the people and their work up to date with the state. */
  refresh() {
    const { view } = this.state;
    if (view.kind !== 'floor') return;
    this.show(view.work);
    this.seat(view);
    this.sort();
    this.point(view.marked);
    this.labels();
  }

  override update(_time: number, delta: number) {
    this.time0 += delta;
    const { still } = this.state;
    const lit = still || Math.floor(this.time0 / BLINK) % 2 === 0;
    const beat = Math.floor(this.time0 / LEAN);
    let i = 0;
    for (const { body, marker, person, place, pose } of this.figures.values()) {
      const working = person.status === 'working';
      if (working) marker.setFrame(lit ? 'mark-working' : 'mark-working-off');
      if (pose.action !== 'idle') continue;
      const { y } = toScreen(this.grid, place.x, place.y);
      // Not all in step
      const lean = working && !still && (beat + i++) % 2 === 1 ? 1 : 0;
      body.setY(Math.round(y) + lean);
    }
  }

  private seat({ id: floor, people }: FloorView) {
    const before = this.state.seats.get(floor);
    const placed = placePeople(people, this.places, before);
    this.state.seats.set(floor, placed);
    if (placed.size !== before?.size || [...placed].some(([id, i]) => before.get(id) !== i)) {
      this.state.report.onSeats(this.state.seats);
    }
    for (const [id, figure] of this.figures) {
      if (placed.has(id)) continue;
      figure.body.destroy();
      figure.marker.destroy();
      this.figures.delete(id);
    }
    const poses = new Map<number, Pose>();
    people.forEach((person, nth) => {
      const index = placed.get(person.id) ?? -1;
      const place = this.places[index];
      if (place === undefined) return;
      const pose = poseOf(person, place);
      poses.set(index, pose);
      const { body, marker } = this.figures.get(person.id) ?? this.figure(person.id);
      this.figures.set(person.id, { body, marker, person, place, pose });
      const at = toScreen(this.grid, place.x, place.y);
      const { drawn, flip } = sprite(pose.facing);
      body.setPosition(Math.round(at.x), Math.round(at.y)).setFlipX(flip);
      const action = `${pose.action}-${drawn}`;
      if (this.state.still) body.play(action).stop();
      // Not all in step
      else body.play({ key: action, repeat: -1, delay: (nth % 4) * 130, showBeforeDelay: true }, true);
      marker.setPosition(Math.round(at.x), Math.round(at.y) - OVERHEAD[place.seated ? 'seated' : 'standing']);
      marker.setVisible(pose.marker !== undefined);
      if (pose.marker !== undefined) marker.setFrame(`mark-${pose.marker}`);
    });
    for (const [index, { back, turned, screen }] of this.chairs) {
      const pose = poses.get(index);
      const away = pose !== undefined && pose.facing !== this.places[index]!.facing;
      back.setVisible(!away);
      turned.setVisible(away);
      screen.setVisible(pose?.screen === true);
    }
  }

  /** Draw what is behind first: whoever sits goes between the parts of their chair. */
  private sort() {
    const seated = new Map<number, Phaser.GameObjects.Sprite>();
    const groups = [...this.pieces];
    if (this.stacked !== undefined) groups.push(this.stacked);
    for (const { body, place } of this.figures.values()) {
      if (place.seated) seated.set(this.places.indexOf(place), body);
      else groups.push({ images: [body], footprint: { x: place.x, y: place.y, w: 0, d: 0 } });
    }
    for (const [index, { seat, back, turned, screen, corner }] of this.chairs) {
      const body = seated.get(index);
      const images = body === undefined ? [turned, seat, back] : [turned, seat, body, back];
      groups.push({ images, footprint: { ...corner, ...this.footprint('chair') } });
      // Just before its desk
      groups.push({ images: [screen], footprint: { x: corner.x, y: corner.y - 0.15, w: 0.5, d: 0 } });
    }
    drawOrder(groups.map(g => g.footprint)).forEach((order, i) => {
      groups[i]!.images.forEach((image, k) => image.setDepth(10 + order + k / 16));
    });
  }

  /** A note on the whiteboard per task, as far as they fit, and a box per finished one. */
  private show(work: FloorView['work']) {
    if (work === this.shown) return;
    this.shown = work;
    for (const image of this.work) image.destroy();
    this.work = [];
    this.stacked = undefined;
    const { board, pallet } = this;
    if (work === undefined) return;
    if (board !== undefined) {
      [work.todo, work.doing, work.done].forEach((count, column) => {
        for (let k = 0; k < Math.min(count, NOTES.across * NOTES.down); k++) {
          const x = board.x + 0.11 + column + (k % NOTES.across) * 0.28;
          const at = toScreen(this.grid, x, board.y + 0.02);
          const z = 77 - Math.floor(k / NOTES.across) * 11;
          this.work.push(this.add.image(Math.round(at.x), Math.round(at.y) - z, 'furniture', `note-${column}`).setDepth(3));
        }
      });
    }
    if (pallet !== undefined && work.done > 0) {
      const boxes = STACK.slice(0, work.done).map(([x, y, z]) => {
        const at = toScreen(this.grid, pallet.x + x, pallet.y + y);
        return this.opens(this.add.image(Math.round(at.x), Math.round(at.y) - z, 'furniture', 'box'), 'boxes');
      });
      this.work.push(...boxes);
      // On the pallet, so just after it
      this.stacked = { images: boxes, footprint: { x: pallet.x + 1, y: pallet.y + 1, w: 0, d: 0 } };
    }
  }

  private figure(id: string) {
    const key = outfitTexture(outfitOf(id, OUTFITS.length));
    const body = this.add.sprite(0, 0, key, '0').setOrigin(0.5, 62 / 64);
    this.anims.createFromAseprite(key, undefined, body);
    body.setInteractive({ pixelPerfect: true, useHandCursor: true });
    body.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (this.controls.clicked(p)) this.state.report.onPerson(id);
    });
    body.on('pointerover', () => this.state.report.onPoint(id));
    body.on('pointerout', () => this.state.report.onPoint(undefined));
    // Over everything: a state is not hidden behind a screen
    const marker = this.add.image(0, 0, 'furniture', 'mark-idle').setDepth(10_000);
    return { body, marker };
  }

  private chair(corner: Point): Chair {
    const { x, y } = toScreen(this.grid, corner.x, corner.y);
    const part = (frame: string) => this.add.image(Math.round(x), Math.round(y), 'furniture', frame);
    return { seat: part('chair'), back: part('chair-back'), turned: part('chair-turned'), screen: part('screen'), corner };
  }

  private footprint(frame: string) {
    const { frames } = this.cache.json.get('furniture-meta') as FurnitureJson;
    return frames[frame]?.footprint ?? { w: 1, d: 1 };
  }

  /** Where each person's name goes, in pixels on the stage. */
  private labels() {
    const { width, height, zoom, scrollX, scrollY } = this.cameras.main;
    this.state.report.onLabels(
      [...this.figures].map(([id, { marker }]) => ({
        id,
        x: Math.round((marker.x - scrollX - width / 2) * zoom + width / 2),
        y: Math.round((marker.y - 15 - scrollY - height / 2) * zoom + height / 2),
      }))
    );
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
    const screen = toScreen(this.grid, tx, ty);
    const piece = this.add.image(screen.x, screen.y, 'furniture', frame);
    const opens = prop(o, 'opens');
    if (typeof opens === 'string') this.opens(piece, opens);
    if (frame === 'pallet') this.pallet = { x: tx, y: ty };
    // On the wall, behind everything; the rest is sorted with the people
    if (frame === 'whiteboard') {
      this.board = { x: tx, y: ty };
      piece.setDepth(2);
    } else this.pieces.push({ images: [piece], footprint: { x: tx, y: ty, ...this.footprint(frame) } });
  }

  private opens(image: Phaser.GameObjects.Image, opens: string) {
    image.setInteractive({ pixelPerfect: true, useHandCursor: true });
    return image.on('pointerup', (p: Phaser.Input.Pointer) => {
      if (this.controls.clicked(p)) this.state.report.onOpen(opens);
    });
  }

  /** The whole floor in view, at a whole zoom, so pixels stay square. */
  private fit() {
    const camera = this.cameras.main;
    const zoom = fitZoom(this.scale.width, this.scale.height, this.size.width + 32, this.size.height + 16);
    camera.setZoom(zoom);
    camera.centerOn(this.size.width / 2, this.size.height / 2);
  }
}
