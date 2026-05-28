import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '../shared/logger';
import {
  BackendsConfigSchema,
  PositionSchema,
  CEOPositionSchema,
  GlobalConfigSchema,
} from '../data/config/schemas';

const SCHEMAS_DIR = path.join(process.cwd(), 'src', 'schemas');

if (!fs.existsSync(SCHEMAS_DIR)) {
  fs.mkdirSync(SCHEMAS_DIR);
}

const schemas = [
  { name: 'backends', schema: BackendsConfigSchema },
  { name: 'position', schema: PositionSchema },
  { name: 'ceo-position', schema: CEOPositionSchema },
  { name: 'config', schema: GlobalConfigSchema },
];

for (const { name, schema } of schemas) {
  // Use the built-in toJSONSchema if available (Zod v4+)
  const jsonSchema = (schema as any).toJSONSchema
    ? (schema as any).toJSONSchema()
    : null;

  if (!jsonSchema) {
    Logger.error(
      `Failed to generate JSON schema for ${name}: toJSONSchema method not found. Check Zod version.`
    );
    continue;
  }

  const filePath = path.join(SCHEMAS_DIR, `${name}.schema.json`);
  fs.writeFileSync(filePath, JSON.stringify(jsonSchema, null, 2));
  Logger.info(`Generated ${filePath}`);
}
