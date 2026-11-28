/**
 * @jest-environment node
 */
/// <reference types="node" />
import { DatabaseSync } from 'node:sqlite';

test('node:sqlite loads inside Jest and enforces foreign keys', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('CREATE TABLE p(id TEXT PRIMARY KEY) STRICT; CREATE TABLE c(p TEXT NOT NULL REFERENCES p(id)) STRICT;');
  expect(() => db.prepare('INSERT INTO c VALUES (?)').run('missing')).toThrow(/FOREIGN KEY/);
  db.close();
});
