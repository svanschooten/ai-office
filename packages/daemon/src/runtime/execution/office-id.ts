import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

/** Where the id is made from. */
interface OfficeState {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
}

/**
 * What marks this office's containers. The home folder is part of it: a copy
 * of one is another office, whose containers must be left alone.
 */
export async function officeId(
  state: OfficeState,
  home: string
): Promise<string> {
  let own = await state.get('office-id');
  if (own === undefined) {
    own = randomUUID();
    await state.set('office-id', own);
  }
  const folder = fs.existsSync(home)
    ? fs.realpathSync(home)
    : path.resolve(home);
  return createHash('sha256')
    .update(`${own}\n${folder}`)
    .digest('hex')
    .slice(0, 32);
}
