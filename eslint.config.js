// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

/**
 * Import boundaries (Phase 3 plan §6, §7, §11.4):
 * - Test-only code (core/db/testing, node:* builtins) never imported by app code.
 * - UI (routes, components) never touches the database layer, except the startup gate.
 * - Only the session module (Phase 5) and tests may mint a ProfileScope.
 * - Zod is imported only through core/validation/zod (applies `jitless: true` for Hermes).
 */
const TEST_ONLY = {
  group: ['**/testing', '**/testing/**', './testing', './testing/**', '@/core/db/testing', '@/core/db/testing/**'],
  message: 'Test-only module: never import it from app code (it must not ship).',
};
const NODE_BUILTINS = { group: ['node:*'], message: 'Node built-ins are test-only.' };
const ZOD = { regex: '^zod(/.*)?$', message: "Import { z } from '@/core/validation/zod' (Hermes-safe jitless config)." };
const SCOPE_FACTORY = {
  group: ['**/scopeFactory', '@/core/db/scopeFactory'],
  message: 'Only the session module may create a ProfileScope.',
};
const SCOPE_TOKEN = {
  name: '@/core/db/scope',
  importNames: ['__scopeConstructToken'],
  message: 'Internal: use createProfileScope (session module only).',
};
const DB_FROM_UI = {
  group: ['@/core/db/*', '!@/core/db/react', '@/core/db/*/**', '!@/core/db/react/**'],
  message: 'UI must not access the database layer directly (repositories are wired through the session in later phases).',
};

const rule = (patterns, paths = [SCOPE_TOKEN]) => ({
  'no-restricted-imports': ['error', { patterns, paths }],
});

const TEST_FILES = ['**/__tests__/**', '**/*.test.ts', '**/*.test.tsx', 'src/core/db/testing/**'];

module.exports = defineConfig([
  expoConfig,
  { ignores: ['dist/*', 'android/**', 'ios/**'] },
  // All app source
  { files: ['src/**/*.{ts,tsx}'], rules: rule([TEST_ONLY, NODE_BUILTINS, ZOD, SCOPE_FACTORY]) },
  // UI: additionally no database access
  {
    files: ['src/app/**/*.{ts,tsx}', 'src/components/**/*.{ts,tsx}', 'src/features/**/components/**/*.{ts,tsx}'],
    rules: rule([TEST_ONLY, NODE_BUILTINS, ZOD, SCOPE_FACTORY, DB_FROM_UI]),
  },
  // The single place that configures Zod
  { files: ['src/core/validation/zod.ts'], rules: rule([TEST_ONLY, NODE_BUILTINS, SCOPE_FACTORY]) },
  // scopeFactory itself, and the future session module, may use the scope constructor
  { files: ['src/core/db/scopeFactory.ts', 'src/core/session/**/*.{ts,tsx}'], rules: rule([TEST_ONLY, NODE_BUILTINS, ZOD], []) },
  // Tests and test-only helpers are unrestricted
  { files: TEST_FILES, rules: { 'no-restricted-imports': 'off' } },
  // Node scripts
  { files: ['scripts/**/*.mjs', 'metro.config.js'], rules: { 'no-restricted-imports': 'off' } },
]);
