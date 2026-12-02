import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const packages = fs.readdirSync(path.join(root, 'packages'));

/** What npm shows and ships for each package. */
describe.each(packages)('packages/%s', name => {
  const dir = path.join(root, 'packages', name);

  it('has a README of its own', () => {
    const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
    const { name: published } = JSON.parse(
      fs.readFileSync(path.join(dir, 'package.json'), 'utf8')
    ) as { name: string };
    expect(readme.split('\n')[0]).toBe(`# ${published}`);
  });

  it("has the repository's license", () => {
    expect(fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8')).toBe(
      fs.readFileSync(path.join(root, 'LICENSE'), 'utf8')
    );
  });
});
