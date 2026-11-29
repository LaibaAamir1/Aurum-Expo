#!/usr/bin/env node
/**
 * Release-bundle guard (Phase 3 plan §11.4 / M5).
 * Builds a production Android bundle and fails if any test-only or development-only
 * marker string is present. A positive control proves the scan can see bundle strings.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const FORBIDDEN = [
  'AURUM_TEST_CODEC_DO_NOT_SHIP',
  'AURUM_TEST_NODE_DRIVER_DO_NOT_SHIP',
  'AURUM_TEST_FS_DO_NOT_SHIP',
  'AURUM_TEST_FAKE_KEYSTORE_DO_NOT_SHIP',
  'AURUM_DEV_SELF_TEST_DO_NOT_SHIP',
];
// Must be present: proves strings are searchable in the Hermes bytecode bundle
// (from migration 0001, which every build ships).
const POSITIVE_CONTROL = 'CREATE TABLE schema_migrations';

// `--dev` builds a development bundle and EXPECTS the dev-only self-test marker to be found.
// It proves the scan can detect a marker when the code is present.
const devMode = process.argv.includes('--dev');

const out = mkdtempSync(path.join(tmpdir(), 'aurum-verify-bundle-'));
try {
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  execFileSync(npx, ['expo', 'export', '--platform', 'android', '--output-dir', out, ...(devMode ? ['--dev'] : [])], {
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, NODE_ENV: 'production' },
    shell: process.platform === 'win32',
  });

  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(hbc|js|bundle)$/.test(name)) files.push(p);
    }
  };
  walk(out);
  if (files.length === 0) throw new Error('No bundle files were produced');

  const hits = [];
  let controlFound = false;
  for (const f of files) {
    const text = readFileSync(f).toString('latin1');
    if (text.includes(POSITIVE_CONTROL)) controlFound = true;
    for (const marker of FORBIDDEN) if (text.includes(marker)) hits.push(`${marker} in ${path.basename(f)}`);
  }
  if (!controlFound) {
    console.error('verify:bundle FAILED: positive control string not found; the scan is not trustworthy.');
    process.exit(1);
  }
  if (devMode) {
    const devFound = hits.some((h) => h.startsWith('AURUM_DEV_SELF_TEST_DO_NOT_SHIP'));
    const testFound = hits.filter((h) => !h.startsWith('AURUM_DEV_SELF_TEST_DO_NOT_SHIP'));
    if (!devFound || testFound.length > 0) {
      console.error(`verify:bundle --dev FAILED: devMarkerFound=${devFound}, testOnlyHits=${testFound.join(', ') || 'none'}`);
      process.exit(1);
    }
    console.log('verify:bundle --dev OK: dev-only marker detected in the development bundle (scan works); no test-only code.');
    process.exit(0);
  }
  if (hits.length > 0) {
    console.error(`verify:bundle FAILED: forbidden code in production bundle:\n  ${hits.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`verify:bundle OK: ${files.length} bundle file(s), no test/dev-only markers, positive control present.`);
} finally {
  rmSync(out, { recursive: true, force: true });
}
