import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..', 'packages');

/** Imports and re-exports of the package's own files, without `import type`. */
const LOADS =
  /^(?:import|export)\s+(?!type\s)(?:[^'";]*?\sfrom\s+)?'(\.[^']*)'/gm;

function loadedBy(file: string): string[] {
  const imports = [...fs.readFileSync(file, 'utf8').matchAll(LOADS)];
  return imports.flatMap(([, from]) => {
    const target = path.resolve(path.dirname(file), from!);
    const found = [`${target}.ts`, path.join(target, 'index.ts')].find(f =>
      fs.existsSync(f)
    );
    return found === undefined ? [] : [found];
  });
}

/** The first way round found from any file back to itself. */
function cycleIn(files: readonly string[]): string[] | undefined {
  const done = new Set<string>();
  const visit = (file: string, trail: string[]): string[] | undefined => {
    if (trail.includes(file))
      return [...trail.slice(trail.indexOf(file)), file];
    if (done.has(file)) return undefined;
    for (const next of loadedBy(file)) {
      const cycle = visit(next, [...trail, file]);
      if (cycle) return cycle;
    }
    done.add(file);
    return undefined;
  };
  for (const file of files) {
    const cycle = visit(file, []);
    if (cycle) return cycle;
  }
  return undefined;
}

describe.each(fs.readdirSync(root))('packages/%s', name => {
  it('has no files that import each other in a circle', () => {
    const src = path.join(root, name, 'src');
    const files = fs
      .readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter(f => f.endsWith('.ts'))
      .map(f => path.join(src, f));
    expect(files.length).toBeGreaterThan(0);
    expect(cycleIn(files)?.map(f => path.relative(src, f))).toBeUndefined();
  });
});
