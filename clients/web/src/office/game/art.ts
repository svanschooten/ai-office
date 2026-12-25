/** The building's art: loading it, and recoloring it for a theme or an outfit. */
import Phaser from 'phaser';
import { OUTFITS, outfitColors, recolor, sceneColors, type ColorMap, type ThemeName } from '../palette';
import { PROJECT_MAPS } from '../seats';

export const MAPS = [...PROJECT_MAPS.map(m => m.map), 'lounge', 'lobby', 'penthouse', 'accounting', 'hr', 'archive', 'engine', 'lab', 'library', 'roof'] as const;

/** Key-colored art, and the themed textures made of it. */
const THEMED = ['floor', 'walls', 'furniture', 'building'] as const;
const keyed = (name: string) => `${name}-key`;

export const outfitTexture = (outfit: number) => `worker-${outfit}`;

export interface FurnitureJson {
  frames: Record<string, { footprint?: { w: number; d: number } }>;
}

interface AsepriteJson {
  frames: Record<string, { frame: { x: number; y: number; w: number; h: number }; duration: number }>;
  meta: { frameTags: Array<{ name: string; from: number; to: number }> };
}

/** Loads everything once, then hands over. */
export class BootScene extends Phaser.Scene {
  constructor(
    private readonly base: string,
    private readonly theme: () => ThemeName,
    private readonly ready: () => void,
    private readonly fail: (message: string) => void
  ) {
    super('boot');
  }

  preload() {
    this.load.setPath(this.base);
    for (const map of MAPS) this.load.tilemapTiledJSON(map, `maps/${map}.tmj`);
    this.load.image(keyed('floor'), 'tiles/floor.png');
    this.load.image(keyed('walls'), 'tiles/walls.png');
    for (const name of ['furniture', 'building']) {
      this.load.atlas(keyed(name), `sprites/${name}.png`, `sprites/${name}.json`);
    }
    // The same file, for the footprints Phaser's atlas parser leaves out
    this.load.json('furniture-meta', 'sprites/furniture.json');
    this.load.image('worker-key', 'chars/worker.png');
    this.load.json('worker', 'chars/worker.json');
    this.load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, (file: Phaser.Loader.File) =>
      this.fail(`The building's art is incomplete: ${file.src} could not be loaded.`)
    );
  }

  create() {
    if (this.load.totalFailed > 0) return;
    paint(this.textures, this.theme());
    const sheet = this.cache.json.get('worker') as AsepriteJson;
    OUTFITS.forEach((outfit, i) => {
      const key = outfitTexture(i);
      const texture = recolored(this.textures, 'worker-key', key, outfitColors(outfit));
      for (const [name, { frame: f }] of Object.entries(sheet.frames)) texture.add(name, 0, f.x, f.y, f.w, f.h);
      // createFromAseprite reads the sheet from the JSON cache, by texture key
      this.cache.json.add(key, sheet);
    });
    this.ready();
  }
}

/** Color the rooms and the building for a theme; what is on screen follows. */
export function paint(textures: Phaser.Textures.TextureManager, theme: ThemeName) {
  const colors = sceneColors(theme);
  for (const name of THEMED) recolored(textures, keyed(name), name, colors);
}

/**
 * A recolored copy of key-colored art, as a canvas texture that is redrawn
 * in place the next time. Atlas frames and their anchors come along.
 */
function recolored(textures: Phaser.Textures.TextureManager, source: string, key: string, colors: ColorMap) {
  const src = textures.get(source);
  const image = src.getSourceImage() as HTMLImageElement;
  let texture = textures.exists(key) ? (textures.get(key) as Phaser.Textures.CanvasTexture) : null;
  if (texture === null) {
    texture = textures.createCanvas(key, image.width, image.height)!;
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
  const { context } = texture;
  context.clearRect(0, 0, image.width, image.height);
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, image.width, image.height);
  recolor(pixels.data, colors);
  context.putImageData(pixels, 0, 0);
  texture.refresh();
  return texture;
}
