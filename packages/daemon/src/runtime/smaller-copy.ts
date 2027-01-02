/**
 * The copy of a photo that models look at (design/PHOTOS.md), made with sharp.
 * Its native code reads a file from outside, so it runs in a process of its
 * own, with no variables of the office: one that crashes or hangs stops alone.
 * What the file is and how large, `checkAttachment` has checked before.
 */
import { execFile } from 'child_process';
import {
  COPY_PIXELS,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_PIXELS,
  MAX_SHOWN_BYTES,
} from '@svanschooten/ai-office-core/attachments';
import { ValidationError } from '@svanschooten/ai-office-core/errors';
import { Logger } from '@svanschooten/ai-office-core/logger';

/**
 * A JPEG of at most `COPY_PIXELS` a side, upright and without notes; undefined
 * when this office can't make one. Throws for a picture that can't be read.
 */
export type SmallerCopy = (image: Buffer) => Promise<Buffer | undefined>;

const NO_SHARP = 3;

/**
 * The image comes in on stdin. Only the loaders of the four formats work. Of
 * an animation the first picture is taken. What is see-through goes on grey,
 * which both dark and light letters stand out from.
 */
const SCRIPT = `
let sharp;
try {
  sharp = require(process.argv[1]);
  sharp.cache(false);
  sharp.block({ operation: ['VipsForeignLoad'] });
  sharp.unblock({ operation: ['Jpeg', 'Png', 'Webp', 'Nsgif'].map(f => 'VipsForeignLoad' + f + 'Buffer') });
} catch {
  process.exit(${NO_SHARP});
}
const [size, pixels] = process.argv.slice(2).map(Number);
const parts = [];
process.stdin.on('data', part => parts.push(part)).on('end', async () => {
  try {
    process.stdout.write(
      await sharp(Buffer.concat(parts), { limitInputPixels: pixels, failOn: 'warning' })
        .autoOrient()
        .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#808080' })
        .jpeg({ quality: 85 })
        .toBuffer()
    );
  } catch {
    process.exitCode = 2;
  }
});
`;

function findSharp(): string | undefined {
  try {
    return require.resolve('sharp');
  } catch {
    return undefined;
  }
}

/** `sharp` is where it is loaded from; `timeoutMs` how long one may take. */
export function smallerCopyWith(
  sharp = findSharp(),
  timeoutMs = 30_000
): SmallerCopy {
  const make = (image: Buffer) =>
    new Promise<Buffer | undefined>((resolve, reject) => {
      if (sharp === undefined) return resolve(undefined);
      const size = String(COPY_PIXELS);
      const child = execFile(
        process.execPath,
        ['-e', SCRIPT, sharp, size, String(MAX_ATTACHMENT_PIXELS)],
        {
          encoding: 'buffer',
          // Windows can't load its libraries without this one
          env: { SystemRoot: process.env['SystemRoot'] },
          timeout: timeoutMs,
          killSignal: 'SIGKILL',
          maxBuffer: MAX_ATTACHMENT_BYTES,
        },
        (error, copy) => {
          if (error === null) {
            return resolve(copy.length <= MAX_SHOWN_BYTES ? copy : undefined);
          }
          // A number or nothing is how the reading ended; a word, that no
          // process could be started
          const { code } = error as { code?: number | string | null };
          if (code === NO_SHARP || typeof code === 'string') {
            Logger.warn('Could not make a smaller copy of a picture', { code });
            return resolve(undefined);
          }
          reject(
            new ValidationError(
              'file',
              "is a picture the office can't read. Save it anew and attach that"
            )
          );
        }
      );
      // A child that ended before it read everything
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(image);
    });
  // One at a time: a large photo takes much memory
  let last = Promise.resolve<unknown>(undefined);
  return image => {
    const next = last.then(() => make(image));
    last = next.catch(() => undefined);
    return next;
  };
}
