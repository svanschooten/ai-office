/**
 * Fields in the office's files that it doesn't know, such as `base_url` for
 * `url`. Reading a file drops them, so an older file stays valid; without
 * this a typo would do nothing, and nobody would hear of it.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'yaml';
import type { z } from 'zod';
import { getConfigDir, getPositionsDir } from '../paths';
import {
  BackendsConfigSchema,
  CEOPositionSchema,
  GlobalConfigSchema,
  PositionSchema,
} from './schemas';
import { unknownSettings } from './settings';

/**
 * Per file, by name: the path of each field, never its value, which can be a
 * key. A file that can't be read has none: loading it says what is wrong.
 */
export function unknownFields(home: string): string[] {
  const config = getConfigDir(home);
  const positions = getPositionsDir(home);
  const files: [string, z.ZodType][] = [
    [path.join(config, 'config.yaml'), GlobalConfigSchema],
    [path.join(config, 'backends.yaml'), BackendsConfigSchema],
    ...yamlFiles(positions).map((name): [string, z.ZodType] => [
      path.join(positions, name),
      name === 'ceo.yaml' ? CEOPositionSchema : PositionSchema,
    ]),
  ];
  return files.flatMap(([file, schema]) => {
    const unknown = unknownIn(file, schema);
    return unknown.length === 0
      ? []
      : [`${unknown.join(', ')} in ${path.relative(home, file)}`];
  });
}

/** What to tell the user, if there is anything. */
export function unknownFieldsWarning(home: string): string | undefined {
  const unknown = unknownFields(home);
  return unknown.length === 0
    ? undefined
    : `The office doesn't know these fields, so they do nothing: ${unknown.join('; ')}. It can be a typo, or a setting of an older version; SCHEMAS.md has the names`;
}

function unknownIn(file: string, schema: z.ZodType): string[] {
  try {
    const data: unknown = yaml.parse(fs.readFileSync(file, 'utf8'));
    return typeof data === 'object' && data !== null && !Array.isArray(data)
      ? unknownSettings(data as Record<string, unknown>, schema)
      : [];
  } catch {
    return [];
  }
}

function yamlFiles(folder: string): string[] {
  try {
    return fs.readdirSync(folder).filter(name => /\.ya?ml$/.test(name));
  } catch {
    return [];
  }
}
