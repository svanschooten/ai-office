/**
 * Writes `src/api/generated/client.ts` from `openapi.json`. With `--check` it
 * only fails if the committed file is out of date.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as prettier from 'prettier';
import { ApiDescription, generateClient } from './client-generator';

const root = process.cwd();
const file = path.join(root, 'src', 'api', 'generated', 'client.ts');

async function main() {
  const api = JSON.parse(
    fs.readFileSync(path.join(root, 'openapi.json'), 'utf8')
  ) as ApiDescription;
  const text = await prettier.format(generateClient(api), {
    ...(await prettier.resolveConfig(file)),
    filepath: file,
  });
  if (!process.argv.includes('--check')) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return;
  }
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) {
    process.stderr.write(
      'The API client is out of date: run `npm run generate:openapi`\n'
    );
    process.exit(1);
  }
}

void main();
