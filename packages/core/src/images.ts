/**
 * What an image file is, read from its first bytes: its format and size in
 * pixels. The name of a file says nothing here, as a worker can give any.
 */

export type ImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export interface ImageInfo {
  type: ImageType;
  width: number;
  height: number;
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The format the first bytes name, if it is one models take. */
export function imageType(bytes: Buffer): ImageType | undefined {
  if (bytes.subarray(0, 8).equals(PNG)) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  const start = bytes.toString('latin1', 0, 12);
  if (/^GIF8[79]a/.test(start)) return 'image/gif';
  if (/^RIFF[^]{4}WEBP$/.test(start)) return 'image/webp';
  return undefined;
}

/**
 * Format and size, or undefined for an image that is cut off or damaged at
 * its start. A provider refuses the whole request for such an image. The
 * picture's own data isn't checked, only that it goes on to its end.
 */
export function readImage(bytes: Buffer): ImageInfo | undefined {
  const type = imageType(bytes);
  if (type === undefined) return undefined;
  let size: [number, number] | undefined;
  try {
    size = SIZES[type](bytes);
  } catch (error) {
    // Reading past the end: the file is cut off
    if (!(error instanceof RangeError)) throw error;
  }
  if (size === undefined || size[0] === 0 || size[1] === 0) return undefined;
  return { type, width: size[0], height: size[1] };
}

const SIZES: Record<
  ImageType,
  (bytes: Buffer) => [number, number] | undefined
> = {
  'image/png': bytes =>
    bytes.toString('latin1', 12, 16) === 'IHDR' && bytes.includes('IEND')
      ? [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
      : undefined,
  'image/gif': gifSize,
  'image/jpeg': jpegSize,
  'image/webp': webpSize,
};

/** Of a file that holds its first picture whole: models look at no other. */
function gifSize(bytes: Buffer): [number, number] | undefined {
  /** Where the colours end that a byte of flags says come next. */
  const afterColours = (at: number, flags: number) =>
    (flags & 0x80) === 0 ? at : at + 3 * 2 ** ((flags & 7) + 1);
  /** Where a row of blocks ends, each with its length before it. */
  const afterBlocks = (at: number): number => {
    let next = at;
    for (;;) {
      const length = bytes.readUInt8(next);
      next += 1 + length;
      if (length === 0) return next;
    }
  };
  let at = afterColours(13, bytes.readUInt8(10));
  // Extensions, such as how long a picture shows
  while (bytes.readUInt8(at) === 0x21) at = afterBlocks(at + 2);
  if (bytes.readUInt8(at) !== 0x2c) return undefined;
  // Throws past the end of the file
  afterBlocks(afterColours(at + 10, bytes.readUInt8(at + 9)) + 1);
  return [bytes.readUInt16LE(6), bytes.readUInt16LE(8)];
}

/**
 * From the frame header, which follows any number of other segments. The
 * picture's data comes after it, up to an end marker: within the data 0xff
 * is always followed by something else.
 */
function jpegSize(bytes: Buffer): [number, number] | undefined {
  let size: [number, number] | undefined;
  let at = 2;
  while (at < bytes.length) {
    if (bytes.readUInt8(at) !== 0xff) return undefined;
    const marker = bytes.readUInt8(at + 1);
    // Fill bytes may come before a marker
    if (marker === 0xff) {
      at++;
      continue;
    }
    const frame =
      marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (frame) size = [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    if (marker === 0xda) {
      return bytes.includes(Buffer.from([0xff, 0xd9]), at) ? size : undefined;
    }
    // The end, without any data before it
    if (marker === 0xd9) return undefined;
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return undefined;
}

function webpSize(bytes: Buffer): [number, number] | undefined {
  if (bytes.length < bytes.readUInt32LE(4) + 8) return undefined;
  switch (bytes.toString('latin1', 12, 16)) {
    case 'VP8 ':
      return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
    case 'VP8L': {
      const bits = bytes.readUInt32LE(21);
      return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    }
    case 'VP8X':
      return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
    default:
      return undefined;
  }
}
