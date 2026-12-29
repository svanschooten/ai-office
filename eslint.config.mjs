import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import { builtinModules } from 'node:module';

const COMPOSITION = {
  regex: '^(\\.\\./)+(composition|daemon|server)$',
  message: 'Only the composition root wires the office together.',
};

/** What a package may not import from the other packages. */
const forbidPackages = (names, why) =>
  names.length === 0
    ? []
    : [
        {
          regex: `^@svanschooten/ai-office-(${names.join('|')})(/|$)`,
          message: why,
        },
      ];

const restrict = (files, patterns, paths = []) => ({
  files,
  rules: { 'no-restricted-imports': ['error', { patterns, paths }] },
});

/**
 * Packages, lowest first: core, then contract (which stands apart: no Node,
 * no other package, so that a browser can use it), then daemon and cli. A
 * package imports only from the ones it is allowed to:
 *   core:     nothing
 *   contract: nothing
 *   daemon:   core
 *   cli:      core, contract (it reaches the daemon only through the API)
 *
 * One exception: `ai-office start` runs the daemon, so the cli package depends
 * on @svanschooten/ai-office-daemon and finds its entry point with `require.resolve` (see
 * packages/cli/src/daemon-entry.ts). It runs the program but imports none of
 * its code; only packages/cli/src/benchmark/ uses its sandbox.
 */

/** Modules only Node has: the contract may use none of them. */
const NODE_ONLY_MODULES = [...builtinModules.filter(name => !name.startsWith('_')), 'undici'];

/**
 * Layers inside the daemon, lowest first. A layer may only import from the
 * layers before it (and from core). The composition root and the daemon entry
 * (src/*.ts) may import anything.
 */
const DAEMON_LAYERS = ['store', 'runtime', 'tools', 'agents', 'api'];

const daemonLayerRules = DAEMON_LAYERS.map((layer, i) => {
  const forbidden = DAEMON_LAYERS.slice(i + 1);
  const patterns = [
    COMPOSITION,
    ...forbidPackages(['contract', 'cli'], 'The daemon builds on core only.'),
  ];
  if (forbidden.length > 0) {
    patterns.push({
      regex: `^(\\.\\./)+(${forbidden.join('|')})(/|$)`,
      message: `${layer}/ may only import from: ${DAEMON_LAYERS.slice(0, i).join(', ') || 'nothing in the daemon (lowest layer)'}.`,
    });
  }
  return restrict([`packages/daemon/src/${layer}/**/*.ts`], patterns);
});

const layerRules = [
  // core: the kernel, then its configuration on top of it
  restrict(
    ['packages/core/src/*.ts', 'packages/core/src/lifecycle/**/*.ts'],
    [
      ...forbidPackages(['contract', 'daemon', 'cli'], 'core imports no other package.'),
      {
        regex: '^(\\./|(\\.\\./)+)config(/|$)',
        message: 'The kernel may not import the configuration built on it.',
      },
    ]
  ),
  restrict(
    ['packages/core/src/config/**/*.ts', 'packages/core/src/scripts/**/*.ts'],
    forbidPackages(['contract', 'daemon', 'cli'], 'core imports no other package.')
  ),
  restrict(
    ['packages/contract/src/**/*.ts'],
    [
      ...forbidPackages(['core', 'daemon', 'cli'], 'contract imports no other package.'),
      { regex: '^node:', message: 'contract must run in a browser: no Node modules.' },
    ],
    NODE_ONLY_MODULES.map(name => ({ name, message: 'contract must run in a browser: no Node modules.' }))
  ),
  ...daemonLayerRules,
  restrict(
    ['packages/daemon/src/*.ts', 'packages/daemon/src/scripts/**/*.ts'],
    forbidPackages(['contract', 'cli'], 'The daemon builds on core only.')
  ),
  restrict(
    ['packages/cli/src/**/*.ts'],
    forbidPackages(['daemon'], 'The CLI reaches the daemon only through the API.')
  ),
  // The benchmark runs what a team made in the daemon's own sandbox. Its
  // command loads it when a run starts, not with every command
  restrict(['packages/cli/src/benchmark/**/*.ts'], []),
];

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['scripts/*.ts'] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "no-console": "warn",
      "no-debugger": "error",
      "prefer-const": "error",
      "no-var": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          "argsIgnorePattern": "^_",
          "varsIgnorePattern": "^_"
        }
      ],
      "@typescript-eslint/explicit-function-return-type": "off",
      "@typescript-eslint/explicit-module-boundary-types": "off",
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/strict-boolean-expressions": "warn",
      "@typescript-eslint/prefer-nullish-coalescing": "warn",
      "@typescript-eslint/prefer-optional-chain": "warn"
    }
  },
  {
    files: ["**/*.test.ts", "**/*.spec.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off"
    }
  },
  {
    // The CLI prints to the terminal; console is its output channel.
    files: ["packages/cli/src/**/*.ts", "scripts/**/*.ts", "tests/bench/**/*.ts"],
    rules: { "no-console": "off" }
  },
  {
    // The logger's console output is what it is for.
    files: ["packages/core/src/logger.ts"],
    rules: { "no-console": "off" }
  },
  ...layerRules,
  {
    // errorMessage itself, in core/src/errors.ts, is the one exception
    files: ["packages/*/src/**/*.ts"],
    ignores: ["packages/contract/src/**", "packages/core/src/errors.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "ConditionalExpression[test.operator='instanceof'][test.right.name='Error'][consequent.property.name='message'][alternate.callee.name='String'][alternate.arguments.0.type='Identifier']",
          message: "Use errorMessage() from @svanschooten/ai-office-core/errors."
        }
      ]
    }
  },
  {
    ignores: ["dist/**", "node_modules/**", "coverage/**"]
  }
);
