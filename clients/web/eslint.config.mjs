/**
 * The web UI's own lint: Vue and TypeScript. The client reaches the office
 * only through the API: of the packages it imports the contract alone.
 */
import eslint from '@eslint/js';
import vue from 'eslint-plugin-vue';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**'] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  ...vue.configs['flat/recommended'],
  {
    files: ['**/*.{ts,vue}'],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { parser: tseslint.parser, extraFileExtensions: ['.vue'] },
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^@svanschooten/ai-office-(?!contract$)',
              message: 'The web UI speaks to the office through @svanschooten/ai-office-contract only.',
            },
          ],
        },
      ],
      // Prettier-like formatting is not lint's business
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/multiline-html-element-content-newline': 'off',
      'vue/html-self-closing': 'off',
      'vue/html-indent': 'off',
      'vue/html-closing-bracket-newline': 'off',
    },
  },
  {
    files: ['server/**/*.mjs', 'vite.config.ts', 'tests/**/*.ts'],
    languageOptions: { globals: globals.node },
  }
);
