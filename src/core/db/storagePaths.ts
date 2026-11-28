import { pathJoin } from './files/fileStore';

export const DEFAULT_DB_NAME = 'aurum-data.db';

export type StoragePaths = {
  /** Directory holding the active database and its -wal/-shm files. */
  dbDirectory: string;
  backupsDir: string;
  quarantineDir: string;
  /** Scratch area for verification working copies. */
  workDir: string;
  /** db-active.json: which database file is active (changes only after a confirmed restore/reset). */
  pointerFile: string;
};

export function storagePaths(dbDirectory: string): StoragePaths {
  return {
    dbDirectory,
    backupsDir: pathJoin(dbDirectory, 'backups'),
    quarantineDir: pathJoin(dbDirectory, 'quarantine'),
    workDir: pathJoin(dbDirectory, 'work'),
    pointerFile: pathJoin(dbDirectory, 'db-active.json'),
  };
}
