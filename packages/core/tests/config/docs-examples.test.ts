/** The YAML examples of SCHEMAS.md are valid as written. */
import * as fs from 'fs';
import * as yaml from 'yaml';
import {
  BackendsConfigSchema,
  CEOPositionSchema,
  ChecksFileSchema,
  GlobalConfigSchema,
  PositionSchema,
} from '../../src/config/schemas';
import { validatePositionTools } from '../../src/position-tools';

const examples = Array.from(
  fs.readFileSync('SCHEMAS.md', 'utf8').matchAll(/```yaml\n([\s\S]*?)```/g),
  match => yaml.parse(match[1]!) as Record<string, unknown> | null
).filter(example => example !== null);

const find = (key: string, value?: unknown) => {
  const found = examples.find(e =>
    value === undefined ? key in e : e[key] === value
  );
  expect(found, `an example with ${key}`).toBeDefined();
  return found!;
};

describe('SCHEMAS.md', () => {
  it('shows a valid backends.yaml', () => {
    BackendsConfigSchema.strict().parse(find('backends'));
  });

  it('shows a valid position', () => {
    const position = PositionSchema.strict().parse(find('id', 'coder'));
    validatePositionTools(position.tools, position.role);
  });

  it('shows valid checks', () => {
    ChecksFileSchema.parse(find('checks'));
  });

  it('shows a valid CEO', () => {
    CEOPositionSchema.strict().parse(find('id', 'ceo'));
  });

  it('shows every global setting, validly', () => {
    const shown = find('max_concurrent_teams');
    GlobalConfigSchema.strict().parse(shown);
    const missing = Object.keys(GlobalConfigSchema.shape).filter(
      key => !(key in shown)
    );
    expect(missing).toEqual([]);
  });
});
