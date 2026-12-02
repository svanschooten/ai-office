/**
 * Writes `openapi.json` from the API's route declarations. With `--check` it
 * only fails if the committed file is out of date.
 */
import * as fs from 'fs';
import * as path from 'path';
import { openApiText } from '../api/openapi';

const file = path.resolve(__dirname, '../../../contract/openapi.json');

if (process.argv.includes('--check')) {
  const committed = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (committed !== openApiText()) {
    process.stderr.write(
      'openapi.json is out of date: run `npm run generate:openapi`\n'
    );
    process.exit(1);
  }
} else {
  fs.writeFileSync(file, openApiText());
}
