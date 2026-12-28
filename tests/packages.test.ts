import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..');
const packages = [
  ...fs
    .readdirSync(path.join(root, 'packages'))
    .map(name => `packages/${name}`),
  'clients/web',
];

const manifest = (dir: string) =>
  JSON.parse(fs.readFileSync(path.join(root, dir, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    private?: boolean;
    dependencies?: Record<string, string>;
  };

/** What npm shows and ships for each package. */
describe.each(packages)('%s', name => {
  const dir = path.join(root, name);

  it('has a README of its own', () => {
    const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
    expect(readme.split('\n')[0]).toBe(`# ${manifest(name).name}`);
  });

  it("has the repository's license", () => {
    expect(fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8')).toBe(
      fs.readFileSync(path.join(root, 'LICENSE'), 'utf8')
    );
  });

  it('is published, in one version with the packages it builds on', () => {
    const { version, private: hidden, dependencies = {} } = manifest(name);
    expect(hidden).not.toBe(true);
    for (const other of packages.map(manifest)) {
      expect(other.version).toBe(version);
      expect([other.name, dependencies[other.name] ?? version]).toEqual([
        other.name,
        version,
      ]);
    }
  });

  it('is in the list of what a release publishes', () => {
    const script = fs.readFileSync(
      path.join(root, '.github/scripts/publish.sh'),
      'utf8'
    );
    expect(/^order=\((.*)\)$/m.exec(script)?.[1]?.split(' ')).toContain(name);
  });
});
