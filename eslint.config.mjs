import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

/**
 * Layers, lowest first. A layer may only import from the layers before it.
 * The composition root and the daemon entry (src/*.ts) may import anything.
 */
const LAYERS = ['core', 'config', 'store', 'runtime', 'tools', 'agents', 'api', 'cli'];

const layerRules = LAYERS.map((layer, i) => {
  const forbidden = LAYERS.slice(i + 1);
  const patterns = [
    {
      regex: '^(\\.\\./)+(composition|daemon|server)$',
      message: 'Only the composition root wires the office together.',
    },
  ];
  if (forbidden.length > 0) {
    patterns.push({
      regex: `^(\\.\\./)+(${forbidden.join('|')})(/|$)`,
      message: `${layer}/ may only import from: ${LAYERS.slice(0, i).join(', ') || 'nothing (lowest layer)'}.`,
    });
  }
  return {
    files: [`src/${layer}/**/*.ts`],
    rules: { 'no-restricted-imports': ['error', { patterns }] },
  };
});

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        project: './tsconfig.json',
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
    files: ["src/cli/**/*.ts"],
    rules: { "no-console": "off" }
  },
  ...layerRules,
  {
    ignores: ["dist/**", "node_modules/**", "coverage/**"]
  }
);
