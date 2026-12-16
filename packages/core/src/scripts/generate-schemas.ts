/**
 * Writes the JSON schemas editors check the configuration files with. With
 * `--check` it only fails if a committed schema is out of date.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as prettier from 'prettier';
import { z } from 'zod';
import {
  BackendsConfigSchema,
  PositionSchema,
  CEOPositionSchema,
  GlobalConfigSchema,
  ChecksFileSchema,
} from '../config/schemas';

const SCHEMAS_DIR = path.resolve(__dirname, '..', '..', 'schemas');

const schemas = {
  backends: BackendsConfigSchema,
  position: PositionSchema,
  'ceo-position': CEOPositionSchema,
  config: GlobalConfigSchema,
  checks: ChecksFileSchema,
};

async function main() {
  const check = process.argv.includes('--check');
  fs.mkdirSync(SCHEMAS_DIR, { recursive: true });
  for (const [name, schema] of Object.entries(schemas)) {
    const file = path.join(SCHEMAS_DIR, `${name}.schema.json`);
    // What a file may say, not what it becomes once parsed: a field with a
    // default is optional to write.
    const json = z.toJSONSchema(schema, { io: 'input' });
    // As `npm run format` leaves it, so that formatting keeps it up to date
    const text = await prettier.format(JSON.stringify(json), {
      ...(await prettier.resolveConfig(file)),
      filepath: file,
    });
    if (!check) {
      fs.writeFileSync(file, text);
    } else if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) {
      process.stderr.write(
        `${path.relative(process.cwd(), file)} is out of date: run \`npm run generate:schemas\`\n`
      );
      process.exitCode = 1;
    }
  }
}

void main();
