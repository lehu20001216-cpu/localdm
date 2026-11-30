import * as nodeCrypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ReaderCacheRecord, ReaderCacheStorage } from '../../src/data/offlineReaderCache';

export class NodeFsReaderCacheStorage implements ReaderCacheStorage {
  private ready = false;
  constructor(private readonly directory: string) {}

  private async ensureDir(): Promise<void> {
    if (this.ready) return;
    await fs.promises.mkdir(this.directory, { recursive: true });
    this.ready = true;
  }

  async read(key: string): Promise<ReaderCacheRecord | null> {
    await this.ensureDir();
    const binPath = path.join(this.directory, `${key}.bin`);
    const shaPath = path.join(this.directory, `${key}.sha256`);
    try {
      const [bytes, digest] = await Promise.all([
        fs.promises.readFile(binPath),
        fs.promises.readFile(shaPath, 'utf8'),
      ]);
      return { bytes: new Uint8Array(bytes), digest };
    } catch {
      return null;
    }
  }

  async write(key: string, bytes: Uint8Array, digest: string): Promise<void> {
    await this.ensureDir();
    const binPath = path.join(this.directory, `${key}.bin`);
    const shaPath = path.join(this.directory, `${key}.sha256`);
    const partBin = path.join(this.directory, `${key}.${Date.now()}.part`);
    const partSha = `${partBin}.sha`;
    try {
      await fs.promises.writeFile(partBin, bytes);
      await fs.promises.writeFile(partSha, digest, 'utf8');
      await fs.promises.rename(partBin, binPath);
      await fs.promises.rename(partSha, shaPath);
    } finally {
      await fs.promises.rm(partBin, { force: true }).catch(() => {});
      await fs.promises.rm(partSha, { force: true }).catch(() => {});
    }
  }

  async remove(key: string): Promise<void> {
    await this.ensureDir();
    await Promise.all([
      fs.promises.rm(path.join(this.directory, `${key}.bin`), { force: true }).catch(() => {}),
      fs.promises.rm(path.join(this.directory, `${key}.sha256`), { force: true }).catch(() => {}),
    ]);
  }

  async clearAll(): Promise<void> {
    await fs.promises.rm(this.directory, { recursive: true, force: true });
    this.ready = false;
  }

  fileUrl(key: string): string | null {
    const p = path.join(this.directory, `${key}.bin`).replace(/\\/g, '/');
    return p.startsWith('/') ? `file://${p}` : `file:///${p}`;
  }
}

export async function nodeSha256Hex(data: Uint8Array | string): Promise<string> {
  const hash = nodeCrypto.createHash('sha256');
  hash.update(typeof data === 'string' ? Buffer.from(data, 'utf8') : data);
  return hash.digest('hex');
}
