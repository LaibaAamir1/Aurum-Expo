import { migration0001 } from './0001_initial';
import type { Migration } from './types';

/** Ordered registry. Append only; never edit a migration that has shipped. */
export const MIGRATIONS: readonly Migration[] = [migration0001];

export const LATEST_SCHEMA_VERSION = MIGRATIONS.length;
