/** The copy of a photo that models look at. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import sharp from 'sharp';
import { ATTACHMENTS_DIR } from '@svanschooten/ai-office-core/attachments';
import { Attachments } from '../../src/runtime/attachments';
import { smallerCopyWith } from '../../src/runtime/smaller-copy';
import { OfficeDatabase } from '../../src/store/office-database';
import { PLACE } from '../../../core/tests/attachment-images';

/** A plain picture, one colour left and another right. */
async function picture(
  width: number,
  height: number,
  format: 'jpeg' | 'png' | 'webp' | 'gif' = 'jpeg',
  { orientation = 1, alpha = 1 } = {}
): Promise<Buffer> {
  const half = await sharp({
    create: {
      width: Math.ceil(width / 2),
      height,
      channels: 4,
      background: { r: 255, g: 0, b: 0, alpha },
    },
  })
    .png()
    .toBuffer();
  const whole = sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 0, g: 0, b: 255, alpha },
    },
  }).composite([{ input: half, left: 0, top: 0 }]);
  // `keepExif` and the orientation: as a camera writes them
  const made =
    orientation === 1
      ? whole
      : whole.withExif({ IFD0: { Copyright: PLACE } }).withMetadata({
          orientation,
        });
  return made[format]().toBuffer();
}

const pixel = async (image: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(image)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const at = (y * info.width + x) * info.channels;
  return [...data.subarray(at, at + 3)];
};

describe('the smaller copy of a photo', () => {
  const make = smallerCopyWith();

  it.each(['jpeg', 'png', 'webp', 'gif'] as const)(
    'is a JPEG of at most 2000 pixels, from a %s',
    async format => {
      const copy = (await make(await picture(2400, 300, format)))!;
      expect(await sharp(copy).metadata()).toMatchObject({
        format: 'jpeg',
        width: 2000,
        height: 250,
      });
    }
  );

  it('stands upright, without notes', async () => {
    const side = await picture(400, 200, 'jpeg', { orientation: 6 });
    expect(side.includes(PLACE)).toBe(true);
    const copy = (await make(side))!;
    const meta = await sharp(copy).metadata();
    expect(meta).toMatchObject({ width: 200, height: 400 });
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    // Turned right: what was left is at the top
    const [red, , blue] = await pixel(copy, 100, 20);
    expect(red).toBeGreaterThan(200);
    expect(blue).toBeLessThan(50);
  });

  it('puts what is see-through on grey', async () => {
    const copy = (await make(await picture(100, 100, 'png', { alpha: 0 })))!;
    for (const value of await pixel(copy, 10, 10)) {
      expect(Math.abs(value - 128)).toBeLessThan(6);
    }
  });

  it('takes the first picture of an animation', async () => {
    const frames = await Promise.all(
      ['red', 'blue'].map(background =>
        sharp({
          create: { width: 20, height: 20, channels: 3, background },
        })
          .png()
          .toBuffer()
      )
    );
    const film = await sharp(frames, { join: { animated: true } })
      .gif()
      .toBuffer();
    expect((await sharp(film).metadata()).pages).toBe(2);
    const copy = (await make(film))!;
    expect(await sharp(copy).metadata()).toMatchObject({ height: 20 });
    expect((await pixel(copy, 5, 5))[0]).toBeGreaterThan(200);
  });

  it('refuses a broken picture, and one of another form', async () => {
    const whole = await picture(2400, 2400, 'png');
    for (const bytes of [
      whole.subarray(0, whole.length / 2),
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'
      ),
    ]) {
      await expect(make(bytes)).rejects.toThrow(/can't read/);
    }
    // The next one is made as before
    await expect(make(await picture(10, 10))).resolves.toBeDefined();
  });

  it('gives up on one that takes too long', async () => {
    await expect(
      smallerCopyWith(undefined, 1)(await picture(2400, 2400))
    ).rejects.toThrow(/can't read/);
  });

  it('is not made where sharp can not be loaded', async () => {
    const without = smallerCopyWith('/nonexistent/sharp.js');
    await expect(without(await picture(10, 10))).resolves.toBeUndefined();
  });

  describe('kept beside the photo', () => {
    let base: string;
    let database: OfficeDatabase;

    beforeEach(async () => {
      base = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-copy-'));
      database = new OfficeDatabase(':memory:');
      await database.initializeSchema();
    });
    afterEach(async () => {
      await database.close();
      fs.rmSync(base, { recursive: true, force: true });
    });

    const kept = async (bytes: Buffer, maker = make) => {
      const attachments = new Attachments(
        database.attachments,
        path.join(base, 'uploads'),
        maker
      );
      const file = await attachments.upload('wide.jpg', bytes, 'me');
      const note = await attachments.send([file.id], 'me', async attach =>
        attach!('p1', base)
      );
      return {
        file,
        note,
        shown: (await attachments.forModel('p1', true)).images,
        names: fs.readdirSync(path.join(base, ATTACHMENTS_DIR)).sort(),
      };
    };

    it('lets a model look at one that was too large before', async () => {
      const { file, note, shown, names } = await kept(await picture(9000, 100));
      expect(file.smaller).toBe(true);
      expect(names).toEqual(['.gitignore', 'wide.jpg', 'wide.small.jpg']);
      expect(note).toContain(
        `${ATTACHMENTS_DIR}/wide.jpg (picture, 9000 x 100`
      );
      expect(note).toContain(`read ${ATTACHMENTS_DIR}/wide.small.jpg`);
      expect(shown).toHaveLength(1);
      expect((await sharp(shown[0]!.data).metadata()).width).toBe(2000);
    });

    it('is not made of a small one that stands upright', async () => {
      const { file, names } = await kept(await picture(100, 100));
      expect(file.smaller).toBeUndefined();
      expect(names).toEqual(['.gitignore', 'wide.jpg']);
    });

    it('is left out without sharp, and the photo is kept', async () => {
      const { file, note, shown, names } = await kept(
        await picture(9000, 100),
        smallerCopyWith('/nonexistent/sharp.js')
      );
      expect(file.smaller).toBeUndefined();
      expect(note).toContain('too large to be shown to a model');
      expect(shown).toEqual([]);
      expect(names).toEqual(['.gitignore', 'wide.jpg']);
    });

    it('keeps nothing of a picture it can not read', async () => {
      const whole = await picture(2400, 2400, 'jpeg');
      // Its frame is there and its end, but not its picture
      const broken = Buffer.concat([
        whole.subarray(0, whole.length / 2),
        Buffer.from([0xff, 0xd9]),
      ]);
      await expect(kept(broken)).rejects.toThrow(/can't read/);
      expect(await database.attachments.unsent()).toEqual([]);
      expect(fs.existsSync(path.join(base, 'uploads'))).toBe(false);
    });
  });
});
