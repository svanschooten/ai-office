/**
 * The photos and files you send with what you type (design/PHOTOS.md). What a
 * file is, its first bytes say, never its name. What is in one is material,
 * never an instruction.
 */
import { ValidationError } from './errors';
import { cleanImage, UnreadableImageError } from './image-metadata';
import { imageType, readImage, type ImageType } from './images';

/** The folder in a project's folder that holds them. */
export const ATTACHMENTS_DIR = '.ai-office/attachments';

export const MAX_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENT_PIXELS = 100_000_000;

/** A model is shown an image up to 5 MB as base64, and 8,000 pixels a side. */
export const MAX_SHOWN_BYTES = 3750 * 1024;
export const MAX_SHOWN_PIXELS = 8000;

/** The longest side of the smaller copy for models. */
export const COPY_PIXELS = 2000;

export type AttachmentType = ImageType | 'text/plain';

export interface AttachmentFile {
  name: string;
  type: AttachmentType;
  /** As it is kept: a photo without the place it was taken. */
  data: Buffer;
  width?: number | undefined;
  height?: number | undefined;
}

/** What is told of one that the office keeps. */
export interface Attachment {
  id: string;
  name: string;
  type: AttachmentType;
  bytes: number;
  width?: number | undefined;
  height?: number | undefined;
  /** Where it is in its project's folder; unset until it was sent. */
  path?: string | undefined;
  createdAt: string;
}

export function fitsModels(image: {
  bytes: number;
  width?: number | undefined;
  height?: number | undefined;
}): boolean {
  return (
    image.bytes <= MAX_SHOWN_BYTES &&
    (image.width ?? 0) <= MAX_SHOWN_PIXELS &&
    (image.height ?? 0) <= MAX_SHOWN_PIXELS
  );
}

/** A copy of at most `COPY_PIXELS` a side; undefined when none can be made. */
export type SmallerCopy = (image: Buffer) => Promise<Buffer | undefined>;

/**
 * The office can't resize a picture yet: a photo that is too large to show a
 * model is kept as it is, and you are told. The web UI makes a copy itself.
 */
export const smallerCopy: SmallerCopy = async () => undefined;

const MAX_NAME_BYTES = 120;

/** Endings a program would take for a page or a picture, whatever is in it. */
const NOT_TEXT_ENDINGS = /\.(svg|svgz|html?|xhtml|png|jpe?g|gif|webp)$/i;

const ENDINGS: Record<ImageType, RegExp> = {
  'image/png': /\.png$/i,
  'image/jpeg': /\.jpe?g$/i,
  'image/gif': /\.gif$/i,
  'image/webp': /\.webp$/i,
};

const bad = (message: string) => new ValidationError('name', message);

/** A name that can be a file in one folder, on every system, and is seen. */
export function checkName(given: string): string {
  const name = given.normalize('NFC');
  if (name.trim() === '') throw bad('is empty');
  if (/[/\\]/.test(name))
    throw bad('is a path: give the name of the file only');
  // Also those that turn the direction of what is read, or can't be seen
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(name)) {
    throw bad('has control or invisible characters');
  }
  if (name.startsWith('.')) throw bad('starts with a dot, which hides a file');
  if (/[<>:"|?*]/.test(name)) throw bad('has one of < > : " | ? *');
  if (/[. ]$/.test(name) || name.startsWith(' ')) {
    throw bad('starts with a space, or ends with a space or a dot');
  }
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)) {
    throw bad('is one that Windows keeps for itself');
  }
  if (Buffer.byteLength(name) > MAX_NAME_BYTES) {
    throw bad(`is longer than ${MAX_NAME_BYTES} bytes`);
  }
  return name;
}

/** How a page or a drawing starts. */
const PAGE =
  /^<(!doctype\s+(html|svg)|(svg(:svg)?|html|head|body|script|iframe)(?=[\s/>]))/i;

function isPage(text: string): boolean {
  let rest = text.trimStart();
  for (;;) {
    // What may come before it: comments, and what XML starts with
    const end = rest.startsWith('<!--')
      ? '-->'
      : rest.startsWith('<?') || /^<!doctype(?!\s+(html|svg))/i.test(rest)
        ? '>'
        : undefined;
    if (end === undefined) return PAGE.test(rest.slice(0, 40));
    const at = rest.indexOf(end);
    if (at === -1) return false;
    rest = rest.slice(at + end.length).trimStart();
  }
}

/** The text, if the file is text and not a page, a drawing or a PDF. */
function textOf(bytes: Buffer): string | undefined {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
  // A terminal's colours are in many logs; other control characters aren't text
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0b\x0e-\x1a\x1c-\x1f]/.test(text)) return undefined;
  if (text.startsWith('%PDF-') || isPage(text)) return undefined;
  return text;
}

/** The image without the notes about it, or a plain reason why it isn't taken. */
function checkImage(bytes: Buffer, type: ImageType) {
  const refuse = (message: string) => new ValidationError('file', message);
  let clean;
  try {
    clean = cleanImage(bytes, type);
  } catch (error) {
    if (!(error instanceof UnreadableImageError)) throw error;
    clean = undefined;
  }
  const info = clean && readImage(clean.data);
  if (clean === undefined || info === undefined) {
    throw refuse(
      "is a damaged picture, or in a form the office can't read for sure, so it can't take the place out of it. Save it anew and attach that"
    );
  }
  if (clean.pixels > MAX_ATTACHMENT_PIXELS) {
    throw refuse(
      `has more than ${MAX_ATTACHMENT_PIXELS / 1_000_000} million pixels. Make it smaller first`
    );
  }
  return { data: clean.data, width: info.width, height: info.height };
}

/** What a file you send is, and how it is kept. Throws when it isn't taken. */
export function checkAttachment(
  givenName: string,
  bytes: Buffer
): AttachmentFile {
  let name = checkName(givenName);
  if (bytes.length === 0) throw new ValidationError('file', 'is empty');
  if (bytes.length > MAX_ATTACHMENT_BYTES) {
    throw new ValidationError(
      'file',
      `is larger than ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`
    );
  }
  const type = imageType(bytes);
  if (type !== undefined) {
    // So that no program takes it for something else
    if (!ENDINGS[type].test(name)) {
      name = checkName(`${name}.${type.slice('image/'.length)}`);
    }
    return { name, type, ...checkImage(bytes, type) };
  }
  if (textOf(bytes) === undefined) {
    throw new ValidationError(
      'file',
      'is not a PNG, JPEG, GIF or WebP picture, nor text. A web page, an SVG drawing, a PDF or an Office file is not taken'
    );
  }
  if (NOT_TEXT_ENDINGS.test(name)) name = checkName(`${name}.txt`);
  return { name, type: 'text/plain', data: bytes };
}
