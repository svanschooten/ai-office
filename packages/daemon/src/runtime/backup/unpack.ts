/** Unpack a backup, and stop before it fills the disk: a small file can hold a large one. */
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { createGunzip } from 'zlib';
import { UnprocessableError } from '@svanschooten/ai-office-core/errors';

/** Left free for everything else on the disk. */
const SPARE_BYTES = 50 * 1024 * 1024;

function freeAt(folder: string): number {
  const { bavail, bsize } = fs.statfsSync(folder);
  return bavail * bsize;
}

/**
 * Gives the checksum of what was unpacked. `copies`: how many of it have to fit
 * there.
 */
export async function unpackBackup(
  file: string,
  to: string,
  { copies = 1, free = freeAt } = {}
): Promise<string> {
  const folder = path.dirname(to);
  const most = (free(folder) - SPARE_BYTES) / copies;
  const hash = createHash('sha256');
  let bytes = 0;
  const counted = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      hash.update(chunk);
      if (bytes <= most) return done(null, chunk);
      done(
        new UnprocessableError(
          `there is too little space in ${path.dirname(folder)} to unpack it, as it is larger than ${Math.max(0, Math.floor(most / 1e6))} MB. Make space there, and don't trust this backup if yours are smaller`
        )
      );
    },
  });
  await pipeline(
    fs.createReadStream(file),
    createGunzip(),
    counted,
    fs.createWriteStream(to, { mode: 0o600 })
  );
  return hash.digest('hex');
}
