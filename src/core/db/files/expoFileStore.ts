import { Directory, File, Paths } from 'expo-file-system';

import type { FileStore } from './fileStore';

const uri = (path: string) => (path.startsWith('file://') ? path : `file://${path.startsWith('/') ? '' : '/'}${path}`);

/** expo-file-system (SDK 58 object API) implementation. Verified on device by the self-test. */
export const expoFileStore: FileStore = {
  async exists(path) {
    return new File(uri(path)).exists || new Directory(uri(path)).exists;
  },
  async size(path) {
    const f = new File(uri(path));
    if (!f.exists) throw new Error('File not found');
    return f.size;
  },
  async copy(from, to) {
    const dest = new File(uri(to));
    if (dest.exists) throw new Error('Copy destination exists');
    await new File(uri(from)).copy(dest);
  },
  async move(from, to) {
    await new File(uri(from)).move(new File(uri(to)), { overwrite: true });
  },
  async remove(path) {
    const f = new File(uri(path));
    if (f.exists) f.delete();
  },
  async removeDir(path) {
    const d = new Directory(uri(path));
    if (d.exists) d.delete();
  },
  async sha256(path) {
    return (await new File(uri(path)).digest('SHA-256')).toLowerCase();
  },
  async readText(path) {
    return new File(uri(path)).text();
  },
  async writeText(path, text) {
    const f = new File(uri(path));
    if (!f.exists) f.create({ intermediates: true });
    await f.write(text);
  },
  async ensureDir(path) {
    new Directory(uri(path)).create({ intermediates: true, idempotent: true });
  },
  async list(dir) {
    const d = new Directory(uri(dir));
    if (!d.exists) return [];
    return d.list().map((entry) => entry.name);
  },
  async availableBytes() {
    return Paths.availableDiskSpace;
  },
};
