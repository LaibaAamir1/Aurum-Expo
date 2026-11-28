export type Migration = {
  /** 1, 2, 3 … contiguous. */
  version: number;
  name: string;
  /** Static SQL only. Its SHA-256 is recorded in schema_migrations and verified at every start. */
  sql: string;
  /** For SQLite 12-step table rebuilds: FKs are switched off before BEGIN and checked before COMMIT. */
  foreignKeysOff?: boolean;
};
