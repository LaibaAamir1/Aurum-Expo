/**
 * File operations needed by backups, quarantine and recovery. Paths are absolute
 * filesystem paths (no file:// prefix). App: expoFileStore.ts; tests: testing/nodeFileStore.ts.
 */
export interface FileStore {
  exists(path: string): Promise<boolean>;
  size(path: string): Promise<number>;
  /** Byte-for-byte copy. Fails if `to` exists. */
  copy(from: string, to: string): Promise<void>;
  /** Rename/move, replacing `to` if it exists (used for atomic pointer writes). */
  move(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  removeDir(path: string): Promise<void>;
  /** Lowercase hex SHA-256 of the file contents (streamed natively, not loaded into JS). */
  sha256(path: string): Promise<string>;
  readText(path: string): Promise<string>;
  writeText(path: string, text: string): Promise<void>;
  ensureDir(path: string): Promise<void>;
  /** Entry names (files and directories) directly inside `dir`; [] if missing. */
  list(dir: string): Promise<string[]>;
  availableBytes(): Promise<number>;
}

export function pathJoin(...parts: string[]): string {
  return parts
    .map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, '') : p.replace(/^[\\/]+|[\\/]+$/g, '')))
    .filter((p) => p.length > 0)
    .join('/');
}

/** Write via temp file + rename so a crash never leaves a half-written file. */
export async function writeTextAtomic(fs: FileStore, path: string, text: string): Promise<void> {
  const tmp = `${path}.tmp`;
  if (await fs.exists(tmp)) await fs.remove(tmp);
  await fs.writeText(tmp, text);
  await fs.move(tmp, path);
}

/** Read JSON written by writeTextAtomic, falling back to a leftover .tmp from an interrupted write. */
export async function readJsonFile<T>(fs: FileStore, path: string): Promise<T | null> {
  for (const candidate of [path, `${path}.tmp`]) {
    if (!(await fs.exists(candidate))) continue;
    try {
      return JSON.parse(await fs.readText(candidate)) as T;
    } catch {
      // try next candidate
    }
  }
  return null;
}

/** The SQLite file set for one database name. */
export function sqliteFileSet(name: string): { main: string; wal: string; shm: string; journal: string } {
  return { main: name, wal: `${name}-wal`, shm: `${name}-shm`, journal: `${name}-journal` };
}
