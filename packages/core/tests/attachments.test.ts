import { describe, expect, it } from 'vitest';
import {
  checkAttachment,
  checkName,
  fitsModels,
  MAX_ATTACHMENT_BYTES,
} from '../src/attachments';
import { readImage } from '../src/images';
import { chunk, gif, jpeg, PLACE, png, riff, webp } from './attachment-images';

const taken = (name: string, data: Buffer) => () => checkAttachment(name, data);

/** Which way up the EXIF left in a file says. */
function orientation(data: Buffer): number | undefined {
  const big = data.indexOf(Buffer.from('MM\0\x2a', 'latin1'));
  return big === -1 ? undefined : data.readUInt16BE(big + 18);
}

describe('the place is taken out of a photo', () => {
  it.each([
    ['a.jpg', jpeg, 'image/jpeg'],
    ['a.png', png, 'image/png'],
    ['a.webp', webp, 'image/webp'],
  ] as const)('%s', (name, make, type) => {
    const original = make({ orientation: 6 });
    expect(original.includes(PLACE)).toBe(true);
    const file = checkAttachment(name, original);
    expect(file).toMatchObject({ type, width: 4, height: 3, name });
    for (const part of [PLACE, 'GPS', 'adobe', 'Photoshop', 'XMP ', 'MPF']) {
      expect(file.data.includes(part), part).toBe(false);
    }
    // It stays the same way up, and a picture that is read again is the same
    expect(orientation(file.data)).toBe(6);
    expect(checkAttachment(name, file.data).data).toEqual(file.data);
    expect(readImage(file.data)).toMatchObject({ width: 4, height: 3 });
  });

  it('adds no EXIF to a photo that is upright', () => {
    for (const make of [jpeg, png, webp]) {
      const { data } = checkAttachment('a', make());
      expect(data.includes('Exif')).toBe(false);
      expect(data.includes('eXIf')).toBe(false);
      expect(data.includes('EXIF')).toBe(false);
    }
  });

  it('keeps the picture data as it is', () => {
    const scan = Buffer.from([1, 0xff, 0x00, 2, 0xff, 0xd7, 3, 0xff, 0xff, 0]);
    const { data } = checkAttachment('a.jpg', jpeg({ scan }));
    expect(data.includes(scan)).toBe(true);
    expect(data.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
  });

  it('takes the comments out of a GIF', () => {
    const { data } = checkAttachment('a.gif', gif());
    expect(data.includes(PLACE)).toBe(false);
    expect(readImage(data)).toMatchObject({ width: 4, height: 3 });
  });

  const broken: [string, Buffer][] = [
    ['a JPEG cut off in its EXIF', jpeg().subarray(0, 40)],
    ['a JPEG without an end', jpeg().subarray(0, -PLACE.length - 2)],
    [
      'a JPEG with EXIF that is no TIFF',
      Buffer.from(
        jpeg().toString('latin1').replace('II*\0', 'XX*\0'),
        'latin1'
      ),
    ],
    ['a PNG cut off', png().subarray(0, 60)],
    ['a PNG with a wrong checksum', Buffer.from(png()).fill(9, 45, 47)],
    [
      'a PNG with an unknown chunk it needs',
      Buffer.concat([
        png().subarray(0, 33),
        chunk('UNKN', Buffer.alloc(1)),
        png().subarray(33),
      ]),
    ],
    [
      'a PNG with something in its end',
      Buffer.concat([
        png().subarray(0, png().indexOf('IEND') - 4),
        chunk('IEND', Buffer.from(PLACE)),
      ]),
    ],
    [
      'a JPEG of more parts than a picture has',
      Buffer.concat([
        jpeg().subarray(0, 2),
        Buffer.alloc(800_000, Buffer.from([0xff, 0xdb, 0, 2])),
        jpeg().subarray(2),
      ]),
    ],
    ['a WebP cut off', webp().subarray(0, 50)],
    [
      'a WebP with EXIF and no header for it',
      riff(
        'RIFF',
        Buffer.concat([
          Buffer.from('WEBP'),
          riff('VP8 ', Buffer.alloc(11, 1)),
          riff('EXIF', checkAttachment('a', jpeg({ orientation: 3 })).data),
        ])
      ),
    ],
    ['a GIF cut off', gif().subarray(0, 20)],
  ];
  it.each(broken)('refuses %s', (_, data) => {
    expect(taken('a', data)).toThrow(/damaged|can't read/);
  });
});

describe('what a file is', () => {
  it('goes by its first bytes, not its name', () => {
    expect(checkAttachment('notes.txt', jpeg())).toMatchObject({
      type: 'image/jpeg',
      name: 'notes.txt.jpeg',
    });
    expect(checkAttachment('photo.jpg', Buffer.from('hello'))).toMatchObject({
      type: 'text/plain',
      name: 'photo.jpg.txt',
    });
    expect(checkAttachment('IMG.JPG', jpeg()).name).toBe('IMG.JPG');
  });

  it.each([
    '<svg xmlns="http://www.w3.org/2000/svg"/>',
    '﻿  <?xml version="1.0"?>\n<!-- a drawing -->\n<svg></svg>',
    '<!DOCTYPE html><p>hi',
    '<!-- a --><HTML>',
    `<!DOCTYPE${' '.repeat(60)}html><p>hi`,
    '<script>alert(1)</script>',
    '%PDF-1.7',
  ])('takes no page, drawing or PDF: %s', text => {
    expect(taken('a.txt', Buffer.from(text))).toThrow(/is not a PNG/);
  });

  it('takes text, markdown and XML that is no page', () => {
    for (const text of [
      'a,b\n1,2\n',
      '# Title\n<br>',
      '<p align="center">x</p>',
      '<?xml version="1.0"?><data/>',
      'café ✓ \x1b[31mred',
    ]) {
      expect(checkAttachment('a.md', Buffer.from(text)).type).toBe(
        'text/plain'
      );
    }
  });

  it('refuses other binary files, and empty ones', () => {
    expect(taken('a', Buffer.from([0x50, 0x4b, 3, 4, 0, 0]))).toThrow(
      /is not a PNG/
    );
    expect(taken('a', Buffer.from([0xc3, 0x28]))).toThrow(/is not a PNG/);
    expect(taken('a', Buffer.alloc(0))).toThrow(/is empty/);
  });

  it('holds the limits on bytes and pixels', () => {
    expect(taken('a.txt', Buffer.alloc(MAX_ATTACHMENT_BYTES + 1, 'a'))).toThrow(
      /larger than 10 MB/
    );
    for (const huge of [
      jpeg({ width: 30000, height: 30000 }),
      png({ width: 20000, height: 20000 }),
      webp({ width: 16000, height: 16000 }),
    ]) {
      expect(taken('a', huge)).toThrow(/million pixels/);
    }
    expect(fitsModels({ bytes: 1000, width: 8000, height: 8000 })).toBe(true);
    expect(fitsModels({ bytes: 1000, width: 8001, height: 1 })).toBe(false);
    expect(fitsModels({ bytes: 3751 * 1024 })).toBe(false);
  });
});

describe('a name', () => {
  it.each([
    '..',
    '../a',
    '/etc/passwd',
    'a\\b',
    '.env',
    '.gitignore',
    'a\nb',
    'a\u0000b',
    'gpj‮.exe',
    'a:b',
    'a.',
    'a ',
    ' a',
    '',
    'CON',
    'nul.txt',
    'x'.repeat(121),
  ])('%j is refused', name => {
    expect(() => checkName(name)).toThrow(/name/);
  });

  it('may have spaces, accents and brackets', () => {
    expect(checkName('Foto (2) van José.jpg')).toBe('Foto (2) van José.jpg');
  });
});
