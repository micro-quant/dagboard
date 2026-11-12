// Reading a release's source archive, a zip, with Node's zlib alone.

import { inflateRawSync } from 'node:zlib';

/** A file of a zip: its path, whether it's executable, as its Unix mode says, and its bytes. */
export interface ZipFile {
  path: string;
  executable: boolean;
  bytes: Uint8Array;
}

/**
 * The files of the zip `bytes`, `where`, in the order of its central directory, stored or
 * deflated, as a release's source.zip is. Refuses zip64, an encrypted entry, and a path that
 * would leave the folder it's unpacked into.
 */
export function readZip(bytes: Uint8Array, where: string): ZipFile[] {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 0xffff); i--) {
    if (data.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) {
    throw new Error(`${where} isn't a zip`);
  }
  const count = data.readUInt16LE(end + 10);
  let offset = data.readUInt32LE(end + 16);
  if (count === 0xffff || offset === 0xffffffff) {
    throw new Error(`${where} is a zip64, which a release's source archive isn't`);
  }
  const files: ZipFile[] = [];
  for (let n = 0; n < count; n++) {
    if (data.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error(`${where}'s central directory is broken`);
    }
    const flags = data.readUInt16LE(offset + 8);
    const method = data.readUInt16LE(offset + 10);
    const compressed = data.readUInt32LE(offset + 20);
    const size = data.readUInt32LE(offset + 24);
    const nameLength = data.readUInt16LE(offset + 28);
    const next = offset + 46 + nameLength + data.readUInt16LE(offset + 30) + data.readUInt16LE(offset + 32);
    const external = data.readUInt32LE(offset + 38);
    const local = data.readUInt32LE(offset + 42);
    const path = data.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset = next;
    if (path.endsWith('/')) continue;
    if (path.startsWith('/') || path.includes('\\') || path.split('/').some((part) => part === '' || part === '.' || part === '..')) {
      throw new Error(`${where} holds ${JSON.stringify(path)}, which isn't a relative path inside it`);
    }
    if ((flags & 1) !== 0 || (method !== 0 && method !== 8)) {
      throw new Error(`${where}'s ${path} is encrypted or compressed with method ${method}: only stored and deflated files are read`);
    }
    if (data.readUInt32LE(local) !== 0x04034b50) {
      throw new Error(`${where}'s ${path} has no local header`);
    }
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    const raw = data.subarray(start, start + compressed);
    const content = method === 0 ? raw : inflateRawSync(raw);
    if (content.length !== size) {
      throw new Error(`${where}'s ${path} unpacks to ${content.length} bytes, not ${size}`);
    }
    files.push({ path, executable: ((external >>> 16) & 0o111) !== 0, bytes: new Uint8Array(content) });
  }
  return files;
}
