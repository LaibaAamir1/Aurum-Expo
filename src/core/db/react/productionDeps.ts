import type { BootstrapDeps } from '../bootstrap';
import type { CorruptionError } from '../errors';
import { expoDriver, EXPO_DEFAULT_DB_DIRECTORY } from '../expoDriver';
import { expoFileStore } from '../files/expoFileStore';
import { storagePaths } from '../storagePaths';

export function productionDeps(onRuntimeCorruption: (e: CorruptionError) => void): BootstrapDeps {
  return {
    driver: expoDriver,
    fs: expoFileStore,
    paths: storagePaths(EXPO_DEFAULT_DB_DIRECTORY),
    now: Date.now,
    // Phase 4 supplies the Android Keystore eraser (K1 = A). Until then no profiles exist.
    keyEraser: null,
    onRuntimeCorruption,
  };
}
