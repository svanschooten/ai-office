/** The file holding the CLI's token: `credentials` in the office home. */
import * as fs from 'fs';
import * as path from 'path';
import { getAIOfficeHome } from './paths';

export function credentialsFile(home: string = getAIOfficeHome()): string {
  return path.join(home, 'credentials');
}

/** The token in the file; undefined when there is none to read. */
export function readCredentials(file: string): string | undefined {
  try {
    const token = fs.readFileSync(file, 'utf8').trim();
    return token === '' ? undefined : token;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Write the file so that only its owner can read it, at no point more. */
export function writeCredentials(file: string, token: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.rmSync(temporary, { force: true });
  fs.writeFileSync(temporary, `${token}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, file);
}
