/**
 * One floor of the building from inside, drawn from a Tiled map, with the
 * people who are on it. The game holds no office state: it draws the view
 * it is given and reports clicks (design/GAME.md, "Structure").
 */
import Phaser from 'phaser';
import type { Reaction } from '../behaviour';
import {
  along,
  drawOrder,
  facing,
  fitZoom,
  fromTiled,
  route,
  sprite,
  toScreen,
  type Facing,
  type Footprint,
  type Grid,
  type Point,
  type Route,
} from '../iso';
import { moves, type Person } from '../model';
import { OUTFITS, PALETTES, hexToRgb } from '../palette';
import { Walkable } from '../path';
import { poseOf, type Pose } from '../poses';
import { framesOf, hungOn, ROWS, type Row, type Signs } from '../signs';
import { outfitOf, placePeople, projectMap, type Place } from '../seats';
import { APART, nextStep, placesOf, startOf, type Whereabouts } from '../whereabouts';
import { outfitTexture, type FurnitureJson } from './art';
import { controls, onResize, type Controls } from './controls';
import type { FloorView, GameState } from './state';

/** Room above the map for the walls, in pixels. */
const HEADROOM = 100;
/** How high the walls are, as drawn. */
const WALL = 92;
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

/** How fast people walk, in tiles per millisecond: a stroll. */
const PACE = 1.7 / 1000;
/** How long someone stays to say something, in milliseconds. */
const TALK = 3500;
/** How many are on their way to say something at a time; the others send letters. */
const VISITS = 3;
const LETTERS = 6;
/** How long a letter, a note or a box is on its way, in milliseconds. */
const FLIGHT = 900;
/** How often those who walk are sorted among what stands on the floor, in milliseconds. */
const SORT = 80;
/** Furniture that hangs on a wall or is in it. */
const ON_WALL: ReadonlySet<string> = new Set(['whiteboard', 'elevator', 'entrance', 'directory', 'cabinet', 'pinboard', 'shelves', 'lessons', 'plinth', 'scoreboard', 'calendar', 'sign-go-none']);
/** How near to the elevator its doors open, in tiles. */
const DOORS = 1.3;

/** Images that stand in one footprint, from back to front. */
interface Group {
  images: ReadonlyArray<Phaser.GameObjects.Image | Phaser.GameObjects.Sprite>;
  footprint: Footprint;
}

interface Figure extends Whereabouts {
  body: Phaser.GameObjects.Sprite;
  marker: Phaser.GameObjects.Image;
  person: Person;
  pose: Pose;
  trip: Trip | undefined;
}

/** A walk over the floor, and what is at its end. */
interface Trip {
  way: Route;
  gone: number;
  /** To their place, out by the elevator, over to someone, or through the lobby. */
  to: 'place' | 'out' | 'visit' | 'pass';
  visit?: { id: string; text: string; message: string | undefined };
  /** Before it: how long they are still in the elevator. */
  wait?: number;
  /** At the end: how long they still stay. */
  stay?: number;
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
  if (view.kind !== 'floor') return 'lobby';
  return view.map === 'project' ? projectMap([...view.people, ...view.away], seats.get(view.id)) : view.map;
}

/** What stays when a floor is drawn again on another map: their corners are the same. */
interface Carried {
  floor: string;
  /** Where everyone was. */
  at: ReadonlyMap<string, Point>;
  /** What the user looked at, from the grid's origin, if they chose it. */
  look: { x: number; y: number; zoom: number } | undefined;
}

export class FloorScene extends Phaser.Scene {
  private grid!: Grid;
  private places: Place[] = [];
  /** Around the meeting table. */
  private meeting: Place[] = [];
  private walkable!: Walkable;
  /** Before the elevator. */
  private door: Point | undefined;
  private elevator: Phaser.GameObjects.Image | undefined;
  private postbox: Point | undefined;
  /** Inside the front door. */
  private entrance: Point | undefined;
  /** Things that show something of the office, by the frame their map names. */
  private changing = new Map<string, Phaser.GameObjects.Image>();
  /** Where things hang in rows. */
  private rows: Array<{ at: Point; opens: string; row: Row }> = [];
  private hung: Phaser.GameObjects.Image[] = [];
  /** What hangs there, to tell whether that changed. */
  private hanging = '';
  private night!: Phaser.GameObjects.Graphics;
  /** Letters on their way. */
  private letters = 0;
  private sorted = 0;
  /** Whoever comes now comes by the elevator: the first were here already. */
  private begun = false;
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
  private carried: Carried | undefined;

  constructor(private readonly state: GameState) {
    super('floor');
  }

  /** Before the same floor starts again on another map. */
  carry() {
    const { view } = this.state;
    if (!this.sys.isActive() || view.kind !== 'floor') return;
    const { midPoint, zoom } = this.cameras.main;
    this.carried = {
      floor: view.id,
      // Who is still in the elevator comes out of it yet
      at: new Map([...this.figures].filter(([, f]) => f.trip?.wait === undefined).map(([id, f]) => [id, f.at])),
      look: this.looked
        ? { x: midPoint.x - this.grid.originX, y: midPoint.y - this.grid.originY, zoom }
        : undefined,
    };
  }

  create() {
    const { view } = this.state;
    if (view.kind !== 'floor') return;
    const carried = this.carried?.floor === view.id ? this.carried : undefined;
    this.reset();
    this.begun = carried !== undefined;
    const map = this.make.tilemap({ key: mapOf(this.state) });
    this.build(map);
    this.furnish(map);
    this.mark = this.add.graphics().setDepth(5);
    this.night = this.darkness(map);
    this.look(carried?.look);
    this.refresh(carried?.at);
  }

  /** The scene is used again for each floor. */
  private reset() {
    this.carried = undefined;
    this.places = [];
    this.meeting = [];
    this.door = undefined;
    this.elevator = undefined;
    this.postbox = undefined;
    this.entrance = undefined;
    this.changing = new Map();
    this.rows = [];
    this.hung = [];
    this.hanging = '';
    this.letters = 0;
    this.begun = false;
    this.figures = new Map();
    this.chairs = new Map();
    this.pieces = [];
    this.board = undefined;
    this.pallet = undefined;
    this.shown = undefined;
    this.work = [];
    this.stacked = undefined;
    this.looked = false;
  }

  /** The floor and its walls. */
  private build(map: Phaser.Tilemaps.Tilemap) {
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
  }

  /** What stands and hangs in the room, and where people can be. */
  private furnish(map: Phaser.Tilemaps.Tilemap) {
    for (const o of map.getObjectLayer('objects')?.objects ?? []) {
      const at = fromTiled(this.grid, o.x ?? 0, o.y ?? 0);
      const facing = (prop(o, 'facing') ?? 'se') as Facing;
      if (o.type === 'furniture') this.put(o, at.x, at.y);
      else if (o.type === 'door') this.door = at;
      else if (o.type === 'entrance') this.entrance = at;
      else if (Object.hasOwn(ROWS, o.type)) this.rows.push({ at, opens: String(prop(o, 'opens')), row: o.type as Row });
      else if (o.type === 'meeting') this.meeting.push({ ...at, kind: 'worker', facing, seated: false });
      else if (o.type === 'place') {
        const rest = prop(o, 'rest') as Place['rest'];
        this.places.push({ ...at, kind: o.name === 'manager' ? 'manager' : 'worker', facing, seated: false, rest });
      } else if (o.type === 'seat') {
        const { w, d } = this.footprint('chair');
        this.chairs.set(this.places.length, this.chair(at));
        this.places.push({ x: at.x + w / 2, y: at.y + d / 2, kind: 'worker', facing, seated: true });
      }
    }
    this.walkable = new Walkable(map.width, map.height, [
      ...this.pieces.map(p => p.footprint),
      ...[...this.chairs.values()].map(c => ({ ...c.corner, ...this.footprint('chair') })),
    ]);
  }

  /** Over the room and who is in it, under the states of those. */
  private darkness({ width: w, height: h }: Phaser.Tilemaps.Tilemap) {
    const corner = (x: number, y: number, up = 0) => {
      const at = toScreen(this.grid, x, y);
      return new Phaser.Math.Vector2(at.x, at.y - up);
    };
    const outline = [corner(0, h), corner(w, h), corner(w, 0), corner(w, 0, WALL), corner(0, 0, WALL), corner(0, h, WALL)];
    return this.add.graphics().setDepth(9_500).fillStyle(0x000000, 0.62).fillPoints(outline, true);
  }

  /** The camera and its controls; `from`: what the user looked at before. */
  private look(from: Carried['look']) {
    const camera = this.cameras.main;
    camera.setBackgroundColor(PALETTES[this.state.theme].background);
    this.fit();
    if (from !== undefined) {
      this.looked = true;
      camera.setZoom(from.zoom);
      camera.centerOn(from.x + this.grid.originX, from.y + this.grid.originY);
    }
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
  }

  /** Bring the people and their work up to date with the state; `were`: where they were on the map before. */
  refresh(were?: Carried['at']) {
    const { view } = this.state;
    if (view.kind !== 'floor') return;
    this.show(view.work);
    this.signs(view.signs);
    this.night.setVisible(view.dark);
    this.seat(view, were);
    this.doors();
    this.sort();
    this.point(view.marked);
    this.labels();
  }

  /** Settle active motion as well as applying the preference to subsequent changes. */
  setStill(still: boolean) {
    if (still) {
      for (const figure of this.figures.values()) {
        if (figure.trip?.to === 'visit' && figure.trip.stay === undefined && figure.trip.visit) {
          this.state.report.onSay(figure.person.id, figure.trip.visit.text, figure.trip.visit.message);
        }
      }
      this.tweens.getTweens().forEach(tween => tween.complete());
      // Rebuild work at its final positions; complete() does not move tween targets.
      this.show(undefined);
    }
    this.refresh();
  }

  /** What an event looks like here, if anything (behaviour.ts). */
  react(reaction: Reaction) {
    if (reaction.kind === 'visit') this.visit(reaction);
    else if (reaction.kind === 'letter') this.letter(reaction);
    else if (reaction.kind === 'pass') this.pass(reaction);
  }

  override update(_time: number, delta: number) {
    this.time0 += delta;
    const { still } = this.state;
    const lit = still || Math.floor(this.time0 / BLINK) % 2 === 0;
    const beat = Math.floor(this.time0 / LEAN);
    let i = 0;
    let walked = false;
    for (const [id, figure] of this.figures) {
      const { body, marker, person, place, pose, trip } = figure;
      const working = person.status === 'working';
      if (working) marker.setFrame(lit ? 'mark-working' : 'mark-working-off');
      if (trip !== undefined) {
        this.walk(id, figure, trip, delta);
        walked = true;
        continue;
      }
      if (pose.action !== 'idle') continue;
      const { y } = toScreen(this.grid, place.x, place.y);
      // Not all in step
      const lean = working && !still && (beat + i++) % 2 === 1 ? 1 : 0;
      body.setY(Math.round(y) + lean);
    }
    if (!walked) return;
    this.sorted += delta;
    if (this.sorted >= SORT) this.sort();
    this.doors();
    this.point(this.state.view.kind === 'floor' ? this.state.view.marked : undefined);
    this.labels();
  }

  private seat({ id: floor, people, away, meeting }: FloorView, were?: Carried['at']) {
    // Who is on a break keeps their desk
    const team = [...people, ...away];
    const placed = this.assign(floor, team);
    this.dismiss(new Set(people.filter(p => placed.has(p.id)).map(p => p.id)));
    // Those who are new come out of the elevator one after another
    let arriving = 0;
    const seats = { placed, places: this.places, table: meeting ? this.meeting : [] };
    for (const { person, place } of placesOf(people, team, seats)) {
      const known = this.figures.get(person.id);
      const figure = known ?? this.enter(person, place, were?.get(person.id));
      const step = nextStep(figure, place, this.state.still);
      Object.assign(figure, { person, place, pose: poseOf(person, place) });
      this.showMarker(figure);
      if (step === 'settle') {
        this.settle(figure);
        this.showMarker(figure);
      } else if (step === 'walk') {
        const arrives = known === undefined && !were?.has(person.id);
        this.setOut(figure, figure.trip?.wait ?? (arrives ? APART * arriving++ : 0));
      }
    }
    this.begun = true;
    this.desks();
  }

  /** A place for everyone of the team, and tell when someone got another. */
  private assign(floor: string, team: readonly Person[]) {
    const before = this.state.seats.get(floor);
    const placed = placePeople(team, this.places, before);
    this.state.seats.set(floor, placed);
    if (placed.size !== before?.size || [...placed].some(([id, i]) => before.get(id) !== i)) {
      this.state.report.onSeats(this.state.seats);
    }
    return placed;
  }

  /** Whoever isn't here any more leaves; those who pass through the lobby never were. */
  private dismiss(here: ReadonlySet<string>) {
    for (const [id, figure] of this.figures) {
      if (figure.trip?.to === 'pass' && !this.state.still) continue;
      if (!here.has(id)) this.leave(id, figure);
    }
  }

  /** To their place, after a while in the elevator if they have to wait. */
  private setOut(figure: Figure, waits: number) {
    if (this.go(figure, figure.place, 'place') && waits > 0) this.hide(figure, waits);
  }

  /** Someone new on the floor: `before`, where they were on the map before. */
  private enter(person: Person, place: Place, before: Point | undefined): Figure {
    const door = this.begun && !this.state.still ? this.door : undefined;
    const at = startOf(place, before, door);
    const figure = { ...this.figure(person.id), person, place, pose: poseOf(person, place), at, trip: undefined };
    this.figures.set(person.id, figure);
    return figure;
  }

  /** Their state over their head, unless they are in the elevator. */
  private showMarker({ marker, pose, trip }: Figure) {
    marker.setVisible(pose.marker !== undefined && trip?.wait === undefined);
    if (pose.marker !== undefined) marker.setFrame(`mark-${pose.marker}`);
  }

  /** The chairs and screens, for who is at them now. */
  private desks() {
    const poses = new Map<Place, Pose>();
    for (const { place, pose, trip } of this.figures.values()) if (trip === undefined) poses.set(place, pose);
    for (const [index, { back, turned, screen }] of this.chairs) {
      const place = this.places[index]!;
      const pose = poses.get(place);
      const turn = pose !== undefined && pose.facing !== place.facing;
      back.setVisible(!turn);
      turned.setVisible(turn);
      screen.setVisible(pose?.screen === true);
    }
  }

  /** At their place, as their state has it. */
  private settle(figure: Figure) {
    const { body, pose, place } = figure;
    figure.trip = undefined;
    figure.at = place;
    body.setVisible(true);
    this.draw(figure);
    const { drawn, flip } = sprite(pose.facing);
    body.setFlipX(flip);
    const action = `${pose.action}-${drawn}`;
    if (this.state.still) body.play(action).stop();
    // Not all in step
    else body.play({ key: action, repeat: -1, delay: outfitOf(figure.person.id, 4) * 130, showBeforeDelay: true }, true);
  }

  /** Draw someone where they are. */
  private draw({ body, marker, at, place, trip }: Figure) {
    const { x, y } = toScreen(this.grid, at.x, at.y);
    const low = trip === undefined && (place.seated || place.rest === 'sit');
    body.setPosition(Math.round(x), Math.round(y));
    marker.setPosition(Math.round(x), Math.round(y) - OVERHEAD[low ? 'seated' : 'standing']);
  }

  /** Set out for a point, or be there at once when there is no way. */
  private go(figure: Figure, to: Point, end: Trip['to'], visit?: Trip['visit']): boolean {
    const path = this.walkable.path(figure.at, to);
    if (path === undefined) {
      if (end === 'place') this.settle(figure);
      return false;
    }
    figure.trip = { way: route(path), gone: 0, to: end, ...(visit === undefined ? {} : { visit }) };
    return true;
  }

  /** In the elevator for a while still. */
  private hide({ body, marker, trip }: Figure, wait: number) {
    trip!.wait = wait;
    body.setVisible(false);
    marker.setVisible(false);
  }

  private walk(id: string, figure: Figure, trip: Trip, delta: number) {
    const { body, marker, pose } = figure;
    if (trip.wait !== undefined) {
      trip.wait -= delta;
      if (trip.wait > 0) return;
      delete trip.wait;
      body.setVisible(true);
      marker.setVisible(pose.marker !== undefined);
    }
    if (trip.stay !== undefined) {
      trip.stay -= delta;
      if (trip.stay <= 0) this.go(figure, figure.place, 'place');
      return;
    }
    trip.gone += delta * PACE;
    const { x, y, facing: way } = along(trip.way, trip.gone);
    figure.at = { x, y };
    this.draw(figure);
    const face = sprite(way);
    body.setFlipX(face.flip).play({ key: `walk-${face.drawn}`, repeat: -1 }, true);
    if (trip.gone < trip.way.length) return;
    if (trip.to === 'out' || trip.to === 'pass') this.remove(id, figure);
    else if (trip.to === 'place') {
      this.settle(figure);
      this.desks();
      this.sort();
    } else {
      const other = this.figures.get(trip.visit!.id);
      if (other !== undefined) {
        const look = sprite(facing(other.at.x - x, other.at.y - y));
        body.setFlipX(look.flip).play(`idle-${look.drawn}`);
      }
      trip.stay = TALK;
      this.state.report.onSay(id, trip.visit!.text, trip.visit!.message);
    }
  }

  /** Out by the elevator. */
  private leave(id: string, figure: Figure) {
    if (figure.trip?.to === 'out' && !this.state.still) return;
    if (this.state.still || this.door === undefined || !this.go(figure, this.door, 'out')) this.remove(id, figure);
  }

  private remove(id: string, { body, marker }: Figure) {
    body.destroy();
    marker.destroy();
    this.figures.delete(id);
  }

  /** Open while someone who comes or goes is near, not for those who pass. */
  private doors() {
    const { door, elevator } = this;
    if (door === undefined || elevator === undefined) return;
    const near = [...this.figures.values()].some(
      ({ trip, at }) =>
        (trip?.to === 'out' || trip?.way.points[0] === door || trip?.way.points.at(-1) === door) &&
        (trip.to !== 'pass' || trip.wait === undefined) &&
        Math.hypot(at.x - door.x, at.y - door.y) < DOORS
    );
    elevator.setFrame(near ? 'elevator-open' : 'elevator');
  }

  /** Through the lobby, one after another: whoever is hired comes in, whoever leaves goes out. */
  private pass({ who, position, way }: Extract<Reaction, { kind: 'pass' }>) {
    const { door, entrance } = this;
    if (this.state.still || door === undefined || entrance === undefined || this.figures.has(who)) return;
    const [from, to] = way === 'in' ? [entrance, door] : [door, entrance];
    const place: Place = { ...to, kind: 'worker', facing: 'se', seated: false };
    const person: Person = { id: who, name: who, role: 'worker', position, status: '', waitReason: undefined };
    const figure: Figure = { ...this.figure(who), person, place, pose: poseOf(person, place), at: from, trip: undefined };
    const ahead = [...this.figures.values()].filter(f => f.trip?.to === 'pass').map(f => f.trip!.wait ?? 0);
    this.figures.set(who, figure);
    if (!this.go(figure, to, 'pass')) return this.remove(who, figure);
    this.hide(figure, ahead.length === 0 ? 0 : Math.max(...ahead) + APART);
  }

  private visit({ from, to, text, message }: Extract<Reaction, { kind: 'visit' }>) {
    const figure = this.figures.get(from);
    const other = this.figures.get(to);
    if (figure === undefined || other === undefined) return;
    // Without walking over, it is still said
    if (this.state.still) return this.state.report.onSay(from, text, message);
    const visits = [...this.figures.values()].filter(f => f.trip?.to === 'visit').length;
    const spot = this.walkable.beside(other.at);
    const busy = figure.trip !== undefined || other.trip !== undefined || visits >= VISITS;
    if (busy || spot === undefined || !this.go(figure, spot, 'visit', { id: to, text, message })) {
      return this.letter({ kind: 'letter', from });
    }
    this.desks();
  }

  private letter(reaction: Extract<Reaction, { kind: 'letter' }>) {
    const sends = 'from' in reaction;
    const figure = this.figures.get(sends ? reaction.from : reaction.to);
    const { postbox } = this;
    if (this.state.still || figure === undefined || postbox === undefined || this.letters >= LETTERS) return;
    const box = toScreen(this.grid, postbox.x + 0.35, postbox.y + 0.35);
    const person = { x: figure.marker.x, y: figure.marker.y + 25 };
    const slot = { x: Math.round(box.x), y: Math.round(box.y) - 25 };
    const [start, end] = sends ? [person, slot] : [slot, person];
    this.letters++;
    const image = this.add.image(start.x, start.y, 'furniture', 'letter').setDepth(9_000);
    this.tweens.add({
      targets: image,
      ...end,
      duration: FLIGHT,
      ease: 'Sine.easeInOut',
      onComplete: () => {
        image.destroy();
        this.letters--;
      },
    });
  }

  /** Draw what is behind first: whoever sits goes between the parts of their chair. */
  private sort() {
    this.sorted = 0;
    const seated = new Map<Place, Phaser.GameObjects.Sprite>();
    const groups = [...this.pieces];
    if (this.stacked !== undefined) groups.push(this.stacked);
    for (const { body, place, at, trip } of this.figures.values()) {
      if (trip === undefined && place.seated) {
        seated.set(place, body);
        continue;
      }
      // On a sofa: just before its front
      const off = trip === undefined && place.rest === 'sit' ? 0.6 : 0;
      const ahead = place.facing === 'se' ? { x: at.x + off, y: at.y } : { x: at.x, y: at.y + off };
      groups.push({ images: [body], footprint: { ...ahead, w: 0, d: 0 } });
    }
    for (const [index, { seat, back, turned, screen, corner }] of this.chairs) {
      const body = seated.get(this.places[index]!);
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
    const before = this.shown;
    if (work === before) return;
    this.shown = work;
    for (const image of this.work) {
      this.tweens.killTweensOf(image);
      image.destroy();
    }
    this.work = [];
    this.stacked = undefined;
    const { board, pallet } = this;
    if (work === undefined) return;
    const moved = before === undefined || this.state.still ? [] : moves(before, work);
    if (board !== undefined) {
      const fit = NOTES.across * NOTES.down;
      const spot = (column: number, k: number) => {
        const at = toScreen(this.grid, board.x + 0.11 + column + (k % NOTES.across) * 0.28, board.y + 0.02);
        return { x: Math.round(at.x), y: Math.round(at.y) - 77 + Math.floor(k / NOTES.across) * 11 };
      };
      [work.todo, work.doing, work.done].forEach((count, column) => {
        // The last ones came from another column
        const came = moved.filter(m => m.to === column);
        for (let k = 0; k < Math.min(count, fit); k++) {
          const { x, y } = spot(column, k);
          const note = this.add.image(x, y, 'furniture', `note-${column}`).setDepth(3);
          this.work.push(note);
          const from = came[k - (count - came.length)]?.from;
          if (from === undefined) continue;
          const last = [work.todo, work.doing, work.done][from]!;
          note.setPosition(spot(from, Math.min(last, fit - 1)).x, spot(from, Math.min(last, fit - 1)).y).setDepth(4);
          this.tweens.add({ targets: note, x, y, duration: FLIGHT, ease: 'Sine.easeInOut' });
        }
      });
    }
    if (pallet !== undefined && work.done > 0) {
      const boxes = STACK.slice(0, work.done).map(([x, y, z]) => {
        const at = toScreen(this.grid, pallet.x + x, pallet.y + y);
        return this.opens(this.add.image(Math.round(at.x), Math.round(at.y) - z, 'furniture', 'box'), 'boxes');
      });
      this.work.push(...boxes);
      // New ones are set down
      const fresh = moved.filter(m => m.to === 2).length;
      for (const box of boxes.slice(Math.max(0, work.done - fresh))) {
        const { y } = box;
        box.setY(y - 24);
        this.tweens.add({ targets: box, y, duration: FLIGHT, ease: 'Quad.easeIn' });
      }
      // On the pallet, so just after it
      this.stacked = { images: boxes, footprint: { x: pallet.x + 1, y: pallet.y + 1, w: 0, d: 0 } };
    }
  }

  /** What the things of the floor show. */
  private signs(signs: Signs | undefined) {
    for (const [name, frame] of framesOf(signs)) this.changing.get(name)?.setFrame(frame);
    const rows = this.rows.map(row => ({ ...row, things: hungOn(row.row, signs) }));
    const hanging = JSON.stringify(rows);
    if (hanging === this.hanging) return;
    this.hanging = hanging;
    for (const thing of this.hung) thing.destroy();
    this.hung = rows.flatMap(({ row, at: start, things, opens: all }) => {
      const { across, apart, high, drop, deep = 0 } = ROWS[row];
      return things.map(({ frame, opens = all }, i) => {
        const at = toScreen(this.grid, start.x + (i % across) * apart, start.y + Math.floor(i / across) * deep);
        const thing = this.add.image(Math.round(at.x), Math.round(at.y) - high + Math.floor(i / across) * drop, 'furniture', frame);
        thing.on('pointerover', () => this.state.report.onPoint(opens));
        thing.on('pointerout', () => this.state.report.onPoint(undefined));
        return this.opens(thing.setDepth(2).setName(opens), opens);
      });
    });
  }

  private figure(id: string): Pick<Figure, 'body' | 'marker'> {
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

  /** Where the name of each person goes, and of each thing on the wall, in pixels on the stage. */
  private labels() {
    const { width, height, zoom, scrollX, scrollY } = this.cameras.main;
    const place = (id: string, x: number, y: number) => ({
      id,
      x: Math.round((x - scrollX - width / 2) * zoom + width / 2),
      y: Math.round((y - scrollY - height / 2) * zoom + height / 2),
    });
    this.state.report.onLabels([
      ...[...this.figures].filter(([, { body }]) => body.visible).map(([id, { marker }]) => place(id, marker.x, marker.y - 15)),
      ...this.hung.map(thing => {
        const { centerX, top } = thing.getBounds();
        return place(thing.name, centerX, top);
      }),
    ]);
  }

  /** A ring on the floor under whoever is marked. */
  private point(id: string | undefined) {
    this.mark.clear();
    const figure = id === undefined ? undefined : this.figures.get(id);
    if (figure === undefined) return;
    const { x, y } = toScreen(this.grid, figure.at.x, figure.at.y);
    const [r, g, b] = hexToRgb(PALETTES[this.state.theme].ramps.post[2]);
    this.mark.lineStyle(2, Phaser.Display.Color.GetColor(r, g, b)).strokeEllipse(x, y, 40, 20);
  }

  /** A piece of furniture: its frame's anchor is its footprint's top corner. */
  private put(o: Phaser.Types.Tilemaps.TiledObject, tx: number, ty: number) {
    const frame = String(prop(o, 'sprite') ?? o.name);
    const screen = toScreen(this.grid, tx, ty);
    const piece = this.add.image(screen.x, screen.y, 'furniture', frame);
    if (framesOf(undefined).has(frame)) this.changing.set(frame, piece);
    const opens = prop(o, 'opens');
    if (typeof opens === 'string') this.opens(piece, opens);
    if (frame === 'pallet') this.pallet = { x: tx, y: ty };
    if (frame === 'postbox') this.postbox = { x: tx, y: ty };
    // On the wall, behind everything; the rest is sorted with the people
    if (ON_WALL.has(frame)) {
      if (frame === 'elevator') this.elevator = piece;
      if (frame === 'whiteboard') this.board = { x: tx, y: ty };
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
