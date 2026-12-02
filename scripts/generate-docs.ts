/**
 * Writes `docs/cli.md` and `docs/api.md`. With `--check` it only fails if a
 * committed file is out of date.
 */
import * as fs from 'fs';
import * as path from 'path';
import { apiReference, cliReference } from './reference-docs';

const files = {
  'docs/cli.md': cliReference(),
  'docs/api.md': apiReference(),
};

const check = process.argv.includes('--check');
for (const [name, text] of Object.entries(files)) {
  const file = path.join(process.cwd(), name);
  if (!check) {
    fs.writeFileSync(file, text);
  } else if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) {
    process.stderr.write(
      `${name} is out of date: run \`npm run generate:docs\`\n`
    );
    process.exit(1);
  }
}
