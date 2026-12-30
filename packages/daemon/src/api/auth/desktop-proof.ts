/**
 * Proof that a caller is on the office's own computer: a random value in the
 * office's home, which only its owner can read and which works once. An address
 * is none, as through a tunnel every office is on `localhost` (ADR-029).
 */
import * as fs from 'fs';
import * as path from 'path';
import { writeCredentials } from '@svanschooten/ai-office-core/credentials';
import { DESKTOP_PROOF_FILE } from '@svanschooten/ai-office-core/desktop';
import { ApiError } from '../errors';
import { Grants } from './grants';

export const PROOF_SECONDS = 30;

export class DesktopProofs {
  private readonly grants: Grants;
  private readonly file: string;

  constructor(home: string, now: () => number = Date.now) {
    this.grants = new Grants(PROOF_SECONDS, now);
    this.file = path.join(home, DESKTOP_PROOF_FILE);
  }

  /** Write one for this token; it is not in the answer. */
  issue(tokenId: string): void {
    writeCredentials(this.file, this.grants.issue({ tokenId }));
  }

  /** Refuse a caller who didn't read it. */
  require(proof: string | undefined, tokenId: string): void {
    const grant = proof === undefined ? undefined : this.grants.take(proof);
    if (grant?.tokenId !== tokenId) {
      throw new ApiError(
        'forbidden',
        "Opening is only for who sits at the office's own computer, and this request doesn't show that. Download the file instead"
      );
    }
    fs.rmSync(this.file, { force: true });
  }
}
