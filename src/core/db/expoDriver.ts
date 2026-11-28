import * as SQLite from 'expo-sqlite';

import type { DbLocation, SqlConnection, SqlDriver, SqlParams } from './driver';

/** Directory where expo-sqlite keeps databases by default (Android: <filesDir>/SQLite). */
export const EXPO_DEFAULT_DB_DIRECTORY: string = SQLite.defaultDatabaseDirectory as string;

function bind(params?: SqlParams): SQLite.SQLiteBindParams {
  return (params ?? []) as SQLite.SQLiteBindValue[];
}

class ExpoConnection implements SqlConnection {
  constructor(private readonly db: SQLite.SQLiteDatabase) {}

  exec(sql: string) {
    return this.db.execAsync(sql);
  }
  async run(sql: string, params?: SqlParams) {
    const r = await this.db.runAsync(sql, bind(params));
    return { changes: r.changes, lastInsertRowId: r.lastInsertRowId };
  }
  get<T>(sql: string, params?: SqlParams) {
    return this.db.getFirstAsync<T>(sql, bind(params));
  }
  all<T>(sql: string, params?: SqlParams) {
    return this.db.getAllAsync<T>(sql, bind(params));
  }
  close() {
    return this.db.closeAsync();
  }
}

export const expoDriver: SqlDriver = {
  async open(location: DbLocation, options) {
    const db = await SQLite.openDatabaseAsync(
      location.name,
      { useNewConnection: options.newConnection, enableChangeListener: false },
      location.directory,
    );
    return new ExpoConnection(db);
  },
};
