// Learn more https://docs.expo.dev/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

/**
 * Test-only code must never reach an app bundle (Phase 3 plan §11.4 / M5):
 * - src/core/db/testing/** (plaintext test codec, node:sqlite driver, node fs store)
 * - every __tests__ directory
 * Jest does not use Metro, so tests are unaffected. `npm run verify:bundle` double-checks.
 */
const blocked = [/[\\/]src[\\/]core[\\/]db[\\/]testing[\\/].*/, /[\\/]src[\\/].*[\\/]__tests__[\\/].*/];
const existing = config.resolver.blockList;
config.resolver.blockList = [...(Array.isArray(existing) ? existing : existing ? [existing] : []), ...blocked];

module.exports = config;
