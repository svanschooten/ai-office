/** The daemon program on this machine, which the CLI runs but never reads. */
import * as path from 'path';
import { packageRoot } from '../config/defaults';

/** The built daemon entry point, also when the CLI runs from src/ with tsx. */
export function daemonEntry(): string {
  return path.join(packageRoot(), 'dist', 'server.js');
}
