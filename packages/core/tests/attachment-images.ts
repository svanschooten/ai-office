/** Small pictures made byte by byte, with a place in them, for the tests. */
import { crc32 } from 'zlib';

/** What a place would be told by: it must not be left anywhere. */
export const PLACE = 'GPS-52.0907N-5.1214E';

const ascii = (text: string) => Buffer.from(text, 'latin1');

/** An EXIF structure: which way up, and a text that stands for the place. */
export function exif(orientation = 1): Buffer {
  const head = Buffer.alloc(26);
  head.write('II', 'latin1');
  head.writeUInt16LE(42, 2);
  head.writeUInt32LE(8, 4);
  head.writeUInt16LE(1, 8);
  head.writeUInt16LE(0x0112, 10);
  head.writeUInt16LE(3, 12);
  head.writeUInt32LE(1, 14);
  head.writeUInt16LE(orientation, 18);
  return Buffer.concat([head, ascii(PLACE)]);
}

export function segment(marker: number, payload: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

function frame(width: number, height: number): Buffer {
  const payload = Buffer.from([8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  payload.writeUInt16BE(height, 1);
  payload.writeUInt16BE(width, 3);
  return payload;
}

export function jpeg({
  width = 4,
  height = 3,
  orientation = 1,
  scan = Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]),
} = {}): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from([...ascii('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0])),
    segment(0xe1, Buffer.concat([ascii('Exif\0\0'), exif(orientation)])),
    segment(0xe1, ascii(`http://ns.adobe.com/xap/1.0/\0<x>${PLACE}</x>`)),
    segment(0xed, ascii(`Photoshop 3.0\0${PLACE}`)),
    segment(0xe2, ascii(`MPF\0${PLACE}`)),
    segment(0xfe, ascii(PLACE)),
    segment(0xdb, Buffer.alloc(65)),
    segment(0xc0, frame(width, height)),
    segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    scan,
    Buffer.from([0xff, 0xd9]),
    // As phones append: a second picture or a film, with its own place
    ascii(PLACE),
  ]);
}

export function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

export function png({ width = 4, height = 3, orientation = 1 } = {}): Buffer {
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('eXIf', exif(orientation)),
    chunk('iTXt', ascii(`XML:com.adobe.xmp\0\0\0\0\0${PLACE}`)),
    chunk('tEXt', ascii(`Comment\0${PLACE}`)),
    chunk('prVt', ascii(PLACE)),
    chunk('IDAT', Buffer.from([1, 2, 3])),
    chunk('IEND', Buffer.alloc(0)),
    ascii(PLACE),
  ]);
}

export function riff(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body, Buffer.alloc(body.length % 2)]);
}

export function webp({ width = 4, height = 3, orientation = 1 } = {}): Buffer {
  const extended = Buffer.alloc(10);
  // EXIF and XMP are there
  extended[0] = 0x0c;
  extended.writeUIntLE(width - 1, 4, 3);
  extended.writeUIntLE(height - 1, 7, 3);
  const picture = Buffer.alloc(11);
  picture.writeUInt16LE(width, 6);
  picture.writeUInt16LE(height, 8);
  const content = Buffer.concat([
    ascii('WEBP'),
    riff('VP8X', extended),
    riff('VP8 ', picture),
    riff('EXIF', exif(orientation)),
    riff('XMP ', ascii(PLACE)),
    riff('UNKN', ascii(PLACE)),
  ]);
  return Buffer.concat([riff('RIFF', content), ascii(PLACE)]);
}

export function gif(): Buffer {
  const block = (text: string) =>
    Buffer.concat([Buffer.from([text.length]), ascii(text), Buffer.from([0])]);
  return Buffer.concat([
    ascii('GIF89a'),
    Buffer.from([4, 0, 3, 0, 0, 0, 0]),
    Buffer.from([0x21, 0xfe]),
    block(PLACE),
    Buffer.from([0x21, 0xff]),
    Buffer.concat([
      Buffer.from([11]),
      ascii('XMP DataXMP'),
      Buffer.from([PLACE.length]),
      ascii(PLACE),
      Buffer.from([0]),
    ]),
    Buffer.from([0x2c, 0, 0, 0, 0, 4, 0, 3, 0, 0, 2, 2, 1, 2, 0, 0x3b]),
    ascii(PLACE),
  ]);
}
