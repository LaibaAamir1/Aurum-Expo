/**
 * Minimal SQL driver contract. The app uses expo-sqlite (expoDriver.ts); Jest uses
 * node:sqlite (testing/nodeDriver.ts). Everything above this layer — Database,
 * migrations, repositories — only sees these interfaces.
 */

export type SqlValue = string | number | null | Uint8Array;
export type SqlParams = readonly SqlValue[];

export type RunResult = {
  changes: number;
  lastInsertRowId: number;
};

export interface SqlConnection {
  /** Static SQL only (DDL, PRAGMA, BEGIN/COMMIT). Never interpolate values into it. */
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlParams): Promise<RunResult>;
  get<T>(sql: string, params?: SqlParams): Promise<T | null>;
  all<T>(sql: string, params?: SqlParams): Promise<T[]>;
  close(): Promise<void>;
}

export type DbLocation = {
  /** Absolute directory path (no file:// prefix). */
  directory: string;
  /** File name inside `directory`, e.g. "aurum-data.db". */
  name: string;
};

export interface SqlDriver {
  open(location: DbLocation, options: { newConnection: boolean }): Promise<SqlConnection>;
}

export function joinPath(directory: string, name: string): string {
  return directory.endsWith('/') || directory.endsWith('\\') ? directory + name : `${directory}/${name}`;
}
