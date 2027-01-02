/**
 * Takes the place a photo was taken, and all else that is about the picture
 * rather than in it, out of an image file, without making the picture anew:
 * its segments are kept or left out. Only what is known to be needed to show
 * it is kept. Which way is up stays.
 *
 * A file that can't be read for sure throws, so nothing of it is passed on.
 */
import { crc32 } from 'zlib';
import type { ImageType } from './images';

export interface CleanImage {
  data: Buffer;
  /** Of the largest picture in it, as a small file can be a huge one. */
  pixels: number;
  /** Its notes say to turn or mirror it. */
  turned: boolean;
}

/** The file can't be read for sure. */
export class UnreadableImageError extends Error {
  constructor() {
    super('unreadable image');
    this.name = 'UnreadableImageError';
  }
}

/** More than any real picture has; each part takes memory of its own. */
const MAX_PARTS = 100_000;

function need(holds: boolean): asserts holds {
  if (!holds) throw new UnreadableImageError();
}

export function cleanImage(bytes: Buffer, type: ImageType): CleanImage {
  try {
    return CLEAN[type](bytes);
  } catch (error) {
    // Reading past the end: the file is cut off
    if (error instanceof RangeError) throw new UnreadableImageError();
    throw error;
  }
}

const CLEAN: Record<ImageType, (bytes: Buffer) => CleanImage> = {
  'image/jpeg': jpeg,
  'image/png': png,
  'image/webp': webp,
  'image/gif': gif,
};

const ascii = (text: string) => Buffer.from(text, 'latin1');

function startsWith(data: Buffer, text: string): boolean {
  return data.subarray(0, text.length).equals(ascii(text));
}

/** Which way up, 1 to 8, from the TIFF structure that EXIF is. */
function orientationOf(tiff: Buffer): number {
  const order = tiff.toString('latin1', 0, 2);
  need(order === 'II' || order === 'MM');
  const little = order === 'II';
  const short = (at: number) =>
    little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at);
  const long = (at: number) =>
    little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at);
  need(short(2) === 42);
  const first = long(4);
  const count = short(first);
  for (let i = 0; i < count; i++) {
    const entry = first + 2 + i * 12;
    if (short(entry) !== 0x0112) continue;
    const value = short(entry + 8);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}

/** An EXIF structure that says which way is up, and nothing else. */
function onlyOrientation(value: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x0112, 10);
  tiff.writeUInt16BE(3, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(value, 18);
  return tiff;
}

function jpegSegment(marker: number, payload: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

/** Where the picture's data after a scan header ends: at the next marker. */
function scanEnd(bytes: Buffer, from: number): number {
  let at = bytes.indexOf(0xff, from);
  while (at !== -1 && at + 1 < bytes.length) {
    const next = bytes[at + 1]!;
    // A stuffed 0xff or a restart marker belongs to the data
    if (next === 0 || (next >= 0xd0 && next <= 0xd7)) {
      at = bytes.indexOf(0xff, at + 2);
    } else if (next === 0xff) {
      at++;
    } else {
      return at;
    }
  }
  throw new UnreadableImageError();
}

/** Tables and frame headers; not `C8`, which is reserved. */
const isFrameOrTable = (marker: number) =>
  (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc8) ||
  marker === 0xdb ||
  marker === 0xdc ||
  marker === 0xdd;

const isFrame = (marker: number) =>
  isFrameOrTable(marker) && marker <= 0xcf && ![0xc4, 0xcc].includes(marker);

function jpeg(bytes: Buffer): CleanImage {
  need(bytes[0] === 0xff && bytes[1] === 0xd8);
  const parts: Buffer[] = [];
  let orientation = 1;
  let pixels = 0;
  let scans = 0;
  let at = 2;
  for (;;) {
    need(parts.length < MAX_PARTS);
    need(bytes.readUInt8(at) === 0xff);
    const marker = bytes.readUInt8(at + 1);
    // Fill bytes may come before a marker
    if (marker === 0xff) {
      at++;
      continue;
    }
    // The end. What a phone appends after it, such as a second picture or a
    // film with its own place, is left out
    if (marker === 0xd9) break;
    const length = bytes.readUInt16BE(at + 2);
    const end = at + 2 + length;
    need(length >= 2 && end <= bytes.length);
    const segment = bytes.subarray(at, end);
    const payload = segment.subarray(4);
    at = end;
    if (marker === 0xe0) {
      // Without the small picture it may hold
      if (startsWith(payload, 'JFIF\0') && payload.length >= 14) {
        const head = Buffer.from(payload.subarray(0, 14));
        head.fill(0, 12);
        parts.push(jpegSegment(marker, head));
      }
    } else if (marker === 0xe1) {
      if (startsWith(payload, 'Exif\0\0')) {
        orientation = orientationOf(payload.subarray(6));
      }
    } else if (marker === 0xe2) {
      // The colours; not the list of further pictures
      if (startsWith(payload, 'ICC_PROFILE\0')) parts.push(segment);
    } else if (marker === 0xee) {
      if (startsWith(payload, 'Adobe') && payload.length === 12) {
        parts.push(segment);
      }
    } else if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) {
      // Other notes about the picture, and comments
    } else if (marker === 0xda) {
      const next = scanEnd(bytes, end);
      parts.push(segment, bytes.subarray(end, next));
      at = next;
      scans++;
    } else {
      need(isFrameOrTable(marker));
      if (isFrame(marker)) {
        pixels = Math.max(
          pixels,
          payload.readUInt16BE(1) * payload.readUInt16BE(3)
        );
      }
      parts.push(segment);
    }
  }
  need(scans > 0 && pixels > 0);
  if (orientation !== 1) {
    const exif = Buffer.concat([
      ascii('Exif\0\0'),
      onlyOrientation(orientation),
    ]);
    // After the JFIF header, which comes first
    const after = parts[0]?.[1] === 0xe0 ? 1 : 0;
    parts.splice(after, 0, jpegSegment(0xe1, exif));
  }
  return {
    data: Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      ...parts,
      Buffer.from([0xff, 0xd9]),
    ]),
    pixels,
    turned: orientation !== 1,
  };
}

/** The chunks that make the picture and its colours. */
const PNG_KEPT = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'cHRM',
  'gAMA',
  'iCCP',
  'sBIT',
  'sRGB',
  'cICP',
  'bKGD',
  'pHYs',
  'sPLT',
  'hIST',
  // A moving picture
  'acTL',
  'fcTL',
  'fdAT',
]);

function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 'latin1');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(
    crc32(chunk.subarray(4, 8 + data.length)),
    8 + data.length
  );
  return chunk;
}

function png(bytes: Buffer): CleanImage {
  const parts: Buffer[] = [bytes.subarray(0, 8)];
  let at = 8;
  let pixels = 0;
  let orientation = 1;
  let data = false;
  for (;;) {
    need(parts.length < MAX_PARTS);
    const length = bytes.readUInt32BE(at);
    const end = at + 12 + length;
    need(end <= bytes.length);
    const type = bytes.toString('latin1', at + 4, at + 8);
    need(/^[A-Za-z]{4}$/.test(type));
    need(
      crc32(bytes.subarray(at + 4, end - 4)) === bytes.readUInt32BE(end - 4)
    );
    const chunk = bytes.subarray(at, end);
    const body = chunk.subarray(8, 8 + length);
    need((at === 8) === (type === 'IHDR'));
    if (type === 'IHDR') {
      need(length === 13);
      pixels = body.readUInt32BE(0) * body.readUInt32BE(4);
    } else if (type === 'fcTL') {
      pixels = Math.max(pixels, body.readUInt32BE(4) * body.readUInt32BE(8));
    } else if (type === 'IEND') {
      need(length === 0);
    } else if (type === 'IDAT') {
      data = true;
    } else if (type === 'eXIf') {
      orientation = orientationOf(body);
    }
    if (PNG_KEPT.has(type)) {
      parts.push(chunk);
    } else {
      // A capital first letter: the picture can't be shown without it
      need(type[0]! >= 'a' || type === 'eXIf');
    }
    at = end;
    if (type === 'IEND') break;
  }
  need(data && pixels > 0);
  if (orientation !== 1) {
    parts.splice(2, 0, pngChunk('eXIf', onlyOrientation(orientation)));
  }
  return { data: Buffer.concat(parts), pixels, turned: orientation !== 1 };
}

interface RiffChunk {
  type: string;
  body: Buffer;
}

function riffChunks(bytes: Buffer): RiffChunk[] {
  const chunks: RiffChunk[] = [];
  let at = 0;
  while (at < bytes.length) {
    need(chunks.length < MAX_PARTS);
    const type = bytes.toString('latin1', at, at + 4);
    const length = bytes.readUInt32LE(at + 4);
    const end = at + 8 + length;
    need(end <= bytes.length);
    chunks.push({ type, body: bytes.subarray(at + 8, end) });
    // Chunks start at even places
    at = end + (length % 2);
  }
  return chunks;
}

function riffChunk({ type, body }: RiffChunk): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length % 2)]);
}

function webpPixels({ type, body }: RiffChunk): number {
  if (type === 'VP8 ') {
    return (body.readUInt16LE(6) & 0x3fff) * (body.readUInt16LE(8) & 0x3fff);
  }
  if (type === 'VP8L') {
    const bits = body.readUInt32LE(1);
    return ((bits & 0x3fff) + 1) * (((bits >>> 14) & 0x3fff) + 1);
  }
  if (type === 'VP8X') {
    return (body.readUIntLE(4, 3) + 1) * (body.readUIntLE(7, 3) + 1);
  }
  return 0;
}

/** Within one picture of a moving one. */
const FRAME_KEPT = new Set(['ALPH', 'VP8 ', 'VP8L']);
const WEBP_KEPT = new Set([...FRAME_KEPT, 'VP8X', 'ANIM', 'ANMF', 'ICCP']);
/** In the flags of `VP8X`: that there is EXIF or XMP. */
const HAS_EXIF = 0x08;
const HAS_XMP = 0x04;

function webp(bytes: Buffer): CleanImage {
  const size = bytes.readUInt32LE(4) + 8;
  need(size <= bytes.length);
  let pixels = 0;
  let orientation = 1;
  let picture = false;
  const measure = (chunk: RiffChunk) => {
    picture ||= chunk.type === 'VP8 ' || chunk.type === 'VP8L';
    pixels = Math.max(pixels, webpPixels(chunk));
  };
  const kept: RiffChunk[] = [];
  for (const chunk of riffChunks(bytes.subarray(12, size))) {
    if (chunk.type === 'EXIF') {
      const { body } = chunk;
      orientation = orientationOf(
        startsWith(body, 'Exif\0\0') ? body.subarray(6) : body
      );
    }
    if (!WEBP_KEPT.has(chunk.type)) continue;
    if (chunk.type === 'ANMF') {
      need(chunk.body.length >= 16);
      const within = riffChunks(chunk.body.subarray(16)).filter(c =>
        FRAME_KEPT.has(c.type)
      );
      within.forEach(measure);
      kept.push({
        type: 'ANMF',
        body: Buffer.concat([
          chunk.body.subarray(0, 16),
          ...within.map(riffChunk),
        ]),
      });
      continue;
    }
    measure(chunk);
    kept.push(chunk);
  }
  need(picture && pixels > 0);
  const extended = kept[0]?.type === 'VP8X' ? kept[0] : undefined;
  if (extended !== undefined) {
    need(extended.body.length >= 10);
    const body = Buffer.from(extended.body);
    body[0] = body[0]! & ~(HAS_EXIF | HAS_XMP);
    if (orientation !== 1) {
      body[0] |= HAS_EXIF;
      kept.push({ type: 'EXIF', body: onlyOrientation(orientation) });
    }
    kept[0] = { type: 'VP8X', body };
  } else {
    need(orientation === 1);
  }
  const content = Buffer.concat([ascii('WEBP'), ...kept.map(riffChunk)]);
  return {
    data: riffChunk({ type: 'RIFF', body: content }),
    pixels,
    turned: orientation !== 1,
  };
}

function gif(bytes: Buffer): CleanImage {
  need(/^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6)));
  /** Past the colour table that a flags byte announces. */
  const afterColours = (next: number, flags: number) =>
    flags & 0x80 ? next + 3 * 2 ** ((flags & 7) + 1) : next;
  /** Past a run of blocks, each of its length, ended by an empty one. */
  const afterBlocks = (from: number) => {
    let next = from;
    for (;;) {
      const length = bytes.readUInt8(next);
      next += 1 + length;
      if (length === 0) return next;
    }
  };
  let pixels = bytes.readUInt16LE(6) * bytes.readUInt16LE(8);
  let pictures = 0;
  let at = afterColours(13, bytes.readUInt8(10));
  const parts = [bytes.subarray(0, at)];
  for (;;) {
    need(parts.length < MAX_PARTS);
    const start = at;
    const kind = bytes.readUInt8(at);
    if (kind === 0x3b) break;
    if (kind === 0x2c) {
      pixels = Math.max(
        pixels,
        bytes.readUInt16LE(at + 5) * bytes.readUInt16LE(at + 7)
      );
      // The colour table, the code size, and the picture itself
      at = afterBlocks(afterColours(at + 10, bytes.readUInt8(at + 9)) + 1);
      pictures++;
      parts.push(bytes.subarray(start, at));
      continue;
    }
    need(kind === 0x21);
    const label = bytes.readUInt8(at + 1);
    at = afterBlocks(at + 2);
    // How long a picture shows, and how often all of them do
    const repeats =
      label === 0xff &&
      /^(NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(
        bytes.toString('latin1', start + 3, start + 14)
      );
    if (label === 0xf9 || repeats) parts.push(bytes.subarray(start, at));
  }
  need(pictures > 0 && pixels > 0);
  parts.push(Buffer.from([0x3b]));
  return { data: Buffer.concat(parts), pixels, turned: false };
}
