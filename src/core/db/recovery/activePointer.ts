import { readJsonFile, writeTextAtomic, type FileStore } from '../files/fileStore';
import { DEFAULT_DB_NAME, type StoragePaths } from '../storagePaths';

export type ActivePointer = {
  version: 1;
  activeName: string;
  /** Why the active database changed (audit trail; no user data). */
  history: { at: number; activeName: string; reason: 'initial' | 'restore' | 'reset' }[];
};

const NAME_RE = /^aurum-data(\.(restored|reset)-\d+)?\.db$/;

export async function readActivePointer(fs: FileStore, paths: StoragePaths): Promise<ActivePointer> {
  const p = await readJsonFile<ActivePointer>(fs, paths.pointerFile);
  if (p && p.version === 1 && typeof p.activeName === 'string' && NAME_RE.test(p.activeName)) return p;
  return { version: 1, activeName: DEFAULT_DB_NAME, history: [] };
}

/**
 * Switch the active database (takes effect at the NEXT cold start — Q1). The previous
 * database file is not renamed, modified or deleted.
 */
export async function switchActiveDatabase(
  fs: FileStore,
  paths: StoragePaths,
  activeName: string,
  reason: 'restore' | 'reset',
  now: number,
): Promise<void> {
  if (!NAME_RE.test(activeName)) throw new Error('Invalid database name');
  const current = await readActivePointer(fs, paths);
  const next: ActivePointer = {
    version: 1,
    activeName,
    history: [...current.history, { at: now, activeName, reason }],
  };
  await writeTextAtomic(fs, paths.pointerFile, JSON.stringify(next));
}
