/**
 * Lint configuration (there was none: `npm run lint` could not even start).
 * Errors are things that are almost always bugs; style-only and noisy rules are off or warnings so the signal stays visible.
 */
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended'],
  env: { node: true, es2022: true, jest: true },
  ignorePatterns: ['dist', 'node_modules', 'coverage', 'prisma/migrations'],
  rules: {
    // The codebase deliberately uses `any` at framework boundaries (guards, interceptors, mocks).
    '@typescript-eslint/no-explicit-any': 'off',
    '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
    '@typescript-eslint/no-empty-function': 'off', // empty route handlers are used in tests and decorators
    '@typescript-eslint/no-var-requires': 'warn',
    '@typescript-eslint/ban-types': 'warn',
    '@typescript-eslint/no-non-null-assertion': 'off',
    'no-empty': ['error', { allowEmptyCatch: true }],
    'no-useless-escape': 'warn',
    'no-case-declarations': 'warn',
    // Real bug catchers stay as errors: no-undef (off for TS), no-dupe-keys, no-unreachable, no-self-assign...
    'no-undef': 'off',
  },
};
