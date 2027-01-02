import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';

// A Mac's temporary folder is behind a link, and the office gives real paths:
// tests that compare the two would all have to look that up
if (process.platform === 'darwin') {
  process.env['TMPDIR'] = realpathSync(tmpdir());
}
