import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { imageType, readImage } from '../src/images';
import { seesImages } from '../src/config/providers';

const design = path.join(__dirname, '../../../design');

/** A frame header after another segment, as cameras write them. */
const jpeg = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc2, 0, 11, 8, 0x02, 0x58, 0x03,
  0x20, 1, 1, 0x11, 0,
  // The data, and the end
  0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1, 2, 3, 0xff, 0xd9,
]);

/** Two colours, an extension, and a picture of one block. */
const gif = Buffer.concat([
  Buffer.from('GIF89a\x20\x03\x58\x02\x80\0\0', 'latin1'),
  Buffer.from([0, 0, 0, 255, 255, 255, 0x21, 0xf9, 4, 0, 0, 0, 0, 0]),
  Buffer.from([0x2c, 0, 0, 0, 0, 0x20, 3, 0x58, 2, 0, 2, 2, 0x4c, 1, 0, 0x3b]),
]);

function webp(kind: string, body: number[]): Buffer {
  const data = Buffer.from(body);
  const head = Buffer.alloc(20);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(12 + data.length, 4);
  head.write(`WEBP${kind}`, 8, 'latin1');
  head.writeUInt32LE(data.length, 16);
  return Buffer.concat([head, data]);
}

describe('readImage', () => {
  it('reads real files', () => {
    const png = fs.readFileSync(path.join(design, 'building/lobby.png'));
    expect(readImage(png)).toEqual({
      type: 'image/png',
      width: 1400,
      height: 820,
    });
    const photo = fs.readFileSync(
      path.join(design, 'AI_Office_design_retro.jpeg')
    );
    expect(readImage(photo)).toMatchObject({ type: 'image/jpeg' });
  });

  it('reads the size of each format', () => {
    expect(readImage(jpeg)).toMatchObject({ width: 800, height: 600 });
    expect(readImage(gif)).toMatchObject({ width: 800, height: 600 });
    const lossy = webp('VP8 ', [0, 0, 0, 0x9d, 1, 0x2a, 0x20, 3, 0x58, 2]);
    expect(readImage(lossy)).toMatchObject({ width: 800, height: 600 });
    const bits = 799 | (599 << 14);
    const lossless = webp('VP8L', [
      0x2f,
      bits & 255,
      (bits >>> 8) & 255,
      (bits >>> 16) & 255,
      bits >>> 24,
    ]);
    expect(readImage(lossless)).toMatchObject({ width: 800, height: 600 });
    const extended = webp('VP8X', [0, 0, 0, 0, 0x1f, 3, 0, 0x57, 2, 0]);
    expect(readImage(extended)).toMatchObject({ width: 800, height: 600 });
  });

  it('refuses one that is cut off, and knows what is no image', () => {
    const png = fs.readFileSync(path.join(design, 'building/lobby.png'));
    const cut = png.subarray(0, 5000);
    expect(imageType(cut)).toBe('image/png');
    expect(readImage(cut)).toBeUndefined();
    expect(readImage(png.subarray(0, 10))).toBeUndefined();
    expect(readImage(jpeg.subarray(0, 12))).toBeUndefined();
    const photo = fs.readFileSync(
      path.join(design, 'AI_Office_design_retro.jpeg')
    );
    expect(readImage(photo.subarray(0, -2))).toBeUndefined();
    // Without the end mark the first picture is whole; with less it isn't
    expect(readImage(gif.subarray(0, -1))).toBeDefined();
    expect(readImage(gif.subarray(0, -2))).toBeUndefined();
    expect(readImage(gif.subarray(0, 10))).toBeUndefined();
    expect(imageType(Buffer.from('<svg xmlns="…"/>'))).toBeUndefined();
    expect(imageType(Buffer.alloc(0))).toBeUndefined();
  });
});

describe('seesImages', () => {
  it("is on by default only on the providers' own servers", () => {
    expect(seesImages({ type: 'anthropic' }, 'm')).toBe(true);
    expect(seesImages({ type: 'openai' }, 'm')).toBe(true);
    const own = 'https://api.openai.com/v1';
    expect(seesImages({ type: 'openai', url: own }, 'm')).toBe(true);
    const other = 'http://localhost:1234/v1';
    expect(seesImages({ type: 'openai', url: other }, 'm')).toBe(false);
    for (const type of ['ollama', 'openai-compatible', 'fake']) {
      expect(seesImages({ type }, 'm')).toBe(false);
    }
  });

  it('follows the setting', () => {
    const type = 'ollama';
    expect(seesImages({ type, vision_models: ['a'] }, 'a')).toBe(true);
    expect(seesImages({ type, vision_models: ['a'] }, 'b')).toBe(false);
    expect(seesImages({ type, vision_models: ['*'] }, 'b')).toBe(true);
    expect(seesImages({ type: 'anthropic', vision_models: [] }, 'a')).toBe(
      false
    );
  });
});
