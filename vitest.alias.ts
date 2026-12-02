import * as path from 'path';

/** `@ai-office/<package>` resolves to the package's source, so tests need no build. */
export const alias = ['core', 'contract', 'daemon', 'cli'].flatMap(name => [
  {
    find: new RegExp(`^@ai-office/${name}$`),
    replacement: path.resolve(__dirname, `packages/${name}/src/index.ts`),
  },
  {
    find: new RegExp(`^@ai-office/${name}/`),
    replacement: `${path.resolve(__dirname, `packages/${name}/src`)}/`,
  },
]);
