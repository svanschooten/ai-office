import * as path from 'path';

const source = (name: string) =>
  path.resolve(__dirname, `packages/${name}/src`);

/** `@ai-office/<package>` resolves to the package's source, so tests need no build. */
export const alias = [
  // The packages with an index; the daemon is imported by module only
  ...['core', 'contract'].map(name => ({
    find: new RegExp(`^@ai-office/${name}$`),
    replacement: `${source(name)}/index.ts`,
  })),
  // @ai-office/cli is the cli package (published as ai-office) in tests only
  ...['core', 'contract', 'daemon', 'cli'].map(name => ({
    find: new RegExp(`^@ai-office/${name}/`),
    replacement: `${source(name)}/`,
  })),
];
