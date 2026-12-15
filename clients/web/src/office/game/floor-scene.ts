/**
 * One floor of the building, drawn from a Tiled map. The game holds no
 * office state: it is told the theme and reports clicks (design/GAME.md,
 * "Structure"). For the spike, three figures walk the routes drawn in the
 * map.
 */
import Phaser from 'phaser';
import { along, drawOrder, fitZoom, fromTiled, route, sprite, toScreen, type Footprint, type Grid, type Route } from '../iso';
import { OUTFITS, PALETTES, outfitColors, recolor, sceneColors, type ColorMap, type ThemeName } from '../palette';

export interface FloorOptions {
  theme: ThemeName;
  /** Figures stand still, for `prefers-reduced-motion`. */
  still: boolean;
  /** Something was clicked: what it opens, and its name in the map. */
  onOpen: (opens: string, name: string) => void;
  /** Where public/office is served. */
  base: string;
}

/** Tiles per second: people walk calmly. */
const SPEED = 1.1;
/** Room above the map for the walls, in pixels. */
const HEADROOM = 100;
/** A press that moves further than this, in pixels, is a drag and not a click. */
const DRAG = 6;

interface Walker {
  body: Phaser.GameObjects.Sprite;
  route: Route;
  distance: number;
}

type Property = { name: string; value: unknown };
const prop = (o: Phaser.Types.Tilemaps.TiledObject, name: string) =>
  (o.properties as Property[] | undefined)?.find(p => p.name === name)?.value;

export class FloorScene extends Phaser.Scene {
  private options: FloorOptions;
  private grid!: Grid;
  private walkers: Walker[] = [];
  /** What stands on the floor, to sort the walkers among. */
  private pieces: Array<{ image: Phaser.GameObjects.Image; footprint: Footprint }> = [];
  /** The press that is going on has become a drag. */
  private dragged = false;
  /** The user zoomed or looked around: a resize keeps their view. */
  private looked = false;
  private size = { width: 0, height: 0 };

  constructor(options: FloorOptions) {
    super('floor');
    this.options = options;
  }

  preload() {
    this.load.setPath(this.options.base);
    this.load.tilemapTiledJSON('map', 'maps/project.tmj');
    this.load.image('floor-key', 'tiles/floor.png');
    this.load.image('walls-key', 'tiles/walls.png');
    this.load.atlas('furniture-key', 'sprites/furniture.png', 'sprites/furniture.json');
    // The same file, for the footprints Phaser's atlas parser leaves out
    this.load.json('furniture-meta', 'sprites/furniture.json');
    this.load.image('worker-key', 'chars/worker.png');
    this.load.json('worker', 'chars/worker.json');
  }

  create() {
    const colors = sceneColors(this.options.theme);
    this.themed('floor-key', 'floor', colors);
    this.themed('walls-key', 'walls', colors);
    this.themed('furniture-key', 'furniture', colors);

    const map = this.make.tilemap({ key: 'map' });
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

    const objects = map.getObjectLayer('objects')?.objects ?? [];
    for (const o of objects) {
      const at = fromTiled(this.grid, o.x ?? 0, o.y ?? 0);
      if (o.type === 'furniture' || o.type === 'seat') this.place(o, at.x, at.y);
    }

    const sheet = this.cache.json.get('worker') as AsepriteJson;
    objects
      .filter(o => o.type === 'route' && o.polyline !== undefined)
      .forEach((o, i) => {
        const start = fromTiled(this.grid, o.x ?? 0, o.y ?? 0);
        const points = o.polyline!.map(p => ({
          x: start.x + (p.x ?? 0) / this.grid.tileHeight,
          y: start.y + (p.y ?? 0) / this.grid.tileHeight,
        }));
        const outfit = OUTFITS[Number(prop(o, 'outfit') ?? i) % OUTFITS.length]!;
        const key = `worker-${i}`;
        this.characterTexture(key, sheet, outfitColors(outfit));
        const body = this.add.sprite(0, 0, key, '0').setOrigin(0.5, 62 / 64);
        this.anims.createFromAseprite(key, undefined, body);
        body.setInteractive({ pixelPerfect: true, useHandCursor: true });
        body.on('pointerup', () => this.open('worker', o.name || `worker ${i + 1}`));
        // Spread out, so they don't start in a crowd
        this.walkers.push({ body, route: route(points), distance: i * 3.3 });
      });
    this.walk(0);

    this.cameras.main.setBackgroundColor(PALETTES[this.options.theme].background);
    this.fit();
    this.scale.on(Phaser.Scale.Events.RESIZE, () => {
      const { x, y } = this.cameras.main.midPoint;
      if (this.looked) this.cameras.main.centerOn(x, y);
      else this.fit();
    });
    this.controls();
  }

  override update(_time: number, delta: number) {
    if (this.options.still) return;
    this.walk(delta / 1000);
  }

  /** Recolor the art for another theme, in place. */
  setTheme(theme: ThemeName) {
    this.options.theme = theme;
    if (!this.sys.isActive()) return;
    const colors = sceneColors(theme);
    this.themed('floor-key', 'floor', colors);
    this.themed('walls-key', 'walls', colors);
    this.themed('furniture-key', 'furniture', colors);
    this.cameras.main.setBackgroundColor(PALETTES[theme].background);
  }

  setStill(still: boolean) {
    this.options.still = still;
    if (still) this.walk(0);
  }

  private open(opens: string, name: string) {
    if (!this.dragged) this.options.onOpen(opens, name);
  }

  private walk(seconds: number) {
    const standing: Footprint[] = this.pieces.map(p => p.footprint);
    for (const w of this.walkers) {
      w.distance += seconds * SPEED;
      const at = along(w.route, w.distance);
      const screen = toScreen(this.grid, at.x, at.y);
      const { drawn, flip } = sprite(at.facing);
      const anim = `${this.options.still ? 'idle' : 'walk'}-${drawn}`;
      if (w.body.anims.currentAnim?.key !== anim) w.body.play({ key: anim, repeat: -1 });
      w.body.setPosition(Math.round(screen.x), Math.round(screen.y)).setFlipX(flip);
      standing.push({ x: at.x, y: at.y, w: 0, d: 0 });
    }
    const places = drawOrder(standing);
    [...this.pieces.map(p => p.image), ...this.walkers.map(w => w.body)].forEach((thing, i) =>
      thing.setDepth(10 + places[i]!)
    );
  }

  /** A piece of furniture: its frame's anchor is its footprint's top corner. */
  private place(o: Phaser.Types.Tilemaps.TiledObject, tx: number, ty: number) {
    const frame = String(prop(o, 'sprite') ?? o.name);
    const meta = (this.cache.json.get('furniture-meta') as FurnitureJson | undefined)?.frames[frame]?.footprint;
    const screen = toScreen(this.grid, tx, ty);
    const piece = this.add.image(screen.x, screen.y, 'furniture', frame);
    // On the wall, behind everything; the rest is sorted with the walkers
    if (frame === 'whiteboard') piece.setDepth(2);
    else this.pieces.push({ image: piece, footprint: { x: tx, y: ty, w: meta?.w ?? 1, d: meta?.d ?? 1 } });
    const opens = prop(o, 'opens');
    if (typeof opens === 'string') {
      piece.setInteractive({ pixelPerfect: true, useHandCursor: true });
      piece.on('pointerup', () => this.open(opens, o.name));
    }
  }

  /**
   * A themed copy of key-colored art, as a canvas texture that is redrawn
   * when the theme changes. Atlas frames and their anchors come along.
   */
  private themed(source: string, key: string, colors: ColorMap) {
    const src = this.textures.get(source);
    const image = src.getSourceImage() as HTMLImageElement;
    let texture = this.textures.exists(key) ? (this.textures.get(key) as Phaser.Textures.CanvasTexture) : null;
    if (texture === null) {
      texture = this.textures.createCanvas(key, image.width, image.height)!;
      for (const name of src.getFrameNames()) {
        const f = src.get(name);
        const copy = texture.add(name, 0, f.cutX, f.cutY, f.cutWidth, f.cutHeight);
        if (copy !== null && f.customPivot) {
          copy.customPivot = true;
          copy.pivotX = f.pivotX;
          copy.pivotY = f.pivotY;
        }
      }
    }
    const context = texture.context;
    context.clearRect(0, 0, image.width, image.height);
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height);
    recolor(pixels.data, colors);
    context.putImageData(pixels, 0, 0);
    texture.refresh();
  }

  /** A worker in an outfit: the sheet recolored, with the Aseprite frames. */
  private characterTexture(key: string, sheet: AsepriteJson, colors: ColorMap) {
    if (this.textures.exists(key)) return;
    const image = this.textures.get('worker-key').getSourceImage() as HTMLImageElement;
    const texture = this.textures.createCanvas(key, image.width, image.height)!;
    texture.context.drawImage(image, 0, 0);
    const pixels = texture.context.getImageData(0, 0, image.width, image.height);
    recolor(pixels.data, colors);
    texture.context.putImageData(pixels, 0, 0);
    for (const [name, f] of Object.entries(sheet.frames)) {
      texture.add(name, 0, f.frame.x, f.frame.y, f.frame.w, f.frame.h);
    }
    texture.refresh();
    // createFromAseprite reads the sheet from the JSON cache, by texture key
    this.cache.json.add(key, sheet);
  }

  /** The whole floor in view, at a whole zoom, so pixels stay square. */
  private fit() {
    const camera = this.cameras.main;
    const zoom = fitZoom(this.scale.width, this.scale.height, this.size.width + 32, this.size.height + 16);
    camera.setZoom(zoom);
    camera.centerOn(this.size.width / 2, this.size.height / 2);
  }

  /** The wheel zooms by whole steps; dragging looks around. */
  private controls() {
    const camera = this.cameras.main;
    this.input.on('wheel', (_p: unknown, _o: unknown, _dx: number, dy: number) => {
      if (dy === 0) return;
      this.looked = true;
      camera.setZoom(Phaser.Math.Clamp(camera.zoom + (dy < 0 ? 1 : -1), 1, 4));
    });
    this.input.on('pointerdown', () => (this.dragged = false));
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (!p.isDown) return;
      this.dragged ||= p.getDistance() > DRAG;
      if (!this.dragged) return;
      this.looked = true;
      camera.scrollX -= (p.x - p.prevPosition.x) / camera.zoom;
      camera.scrollY -= (p.y - p.prevPosition.y) / camera.zoom;
    });
  }
}

interface FurnitureJson {
  frames: Record<string, { footprint?: { w: number; d: number } }>;
}

interface AsepriteJson {
  frames: Record<string, { frame: { x: number; y: number; w: number; h: number }; duration: number }>;
  meta: { frameTags: Array<{ name: string; from: number; to: number }> };
}
