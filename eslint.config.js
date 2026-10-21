import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'playwright-report/**',
      'test-results/**',
      '**/*.d.ts',
      'packages/app/dev-dist/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node, ...globals.es2022 },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: ['packages/engine/src/**/*.ts', 'packages/schema/src/**/*.ts'],
    rules: {
      // The engine must stay free of React and app code.
      'no-restricted-imports': [
        'error',
        { patterns: ['react', 'react-dom', '@linseed/app', '@linseed/app/*'] },
      ],
    },
  },
  {
    files: ['packages/app/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // The engine is an imperative, intentionally mutable handle (like a canvas context).
      'react-hooks/immutability': 'off',
      'react-hooks/refs': 'off',
    },
  },
);
