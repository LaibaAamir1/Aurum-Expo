/// <reference types="node" />
/** TEST ONLY — node:fs FileStore for Jest. Excluded from app bundles. */
import { createHash } from 'node:crypto';
import { constants, createReadStream, existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';

import type { FileStore } from '../files/fileStore';

export function createNodeFileStore(options: { availableBytes?: () => number } = {}): FileStore {
  return {
    async exists(path) {
      return existsSync(path);
    },
    async size(path) {
      return (await stat(path)).size;
    },
    async copy(from, to) {
      await copyFile(from, to, constants.COPYFILE_EXCL);
    },
    async move(from, to) {
      await rename(from, to);
    },
    async remove(path) {
      await rm(path, { force: true });
    },
    async removeDir(path) {
      await rm(path, { recursive: true, force: true });
    },
    sha256(path) {
      return new Promise((resolve, reject) => {
        const h = createHash('sha256');
        createReadStream(path)
          .on('data', (c) => h.update(c))
          .on('error', reject)
          .on('end', () => resolve(h.digest('hex')));
      });
    },
    async readText(path) {
      return readFile(path, 'utf8');
    },
    async writeText(path, text) {
      await writeFile(path, text, 'utf8');
    },
    async ensureDir(path) {
      await mkdir(path, { recursive: true });
    },
    async list(dir) {
      return existsSync(dir) ? readdir(dir) : [];
    },
    async availableBytes() {
      return options.availableBytes ? options.availableBytes() : Number.MAX_SAFE_INTEGER;
    },
  };
}
