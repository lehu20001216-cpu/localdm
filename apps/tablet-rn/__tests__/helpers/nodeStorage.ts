import * as nodeCrypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { CardStore } from '../../src/data/cardStore';
import type { ReaderCacheRecord, ReaderCacheStorage } from '../../src/data/offlineReaderCache';

function encodeKeyBase64Url(key: string): string {
  return Buffer.from(key, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export class NodeFsCardStore implements CardStore {
  readonly supported = true;
  private dirReady = false;
  private opening: Promise<void> | null = null;
  private readonly present = new Set<string>();

  constructor(private readonly directory: string) {}

  private fileName(key: string): string {
    return `v2-${key.slice(key.lastIndexOf('|') + 1)}-${encodeKeyBase64Url(key)}`;
  }

  private filePath(key: string): string {
    return path.join(this.directory, this.fileName(key));
  }

  async open(): Promise<void> {
    if (this.opening) return this.opening;
    this.opening = (async () => {
      await fs.promises.mkdir(this.directory, { recursive: true });
      this.present.clear();
      const entries = await fs.promises.readdir(this.directory, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const match = /^v2-([0-9a-f]{64})-/.exec(entry.name);
        if (match && !entry.name.endsWith('.part') && await nodeSha256Hex(await fs.promises.readFile(path.join(this.directory, entry.name))) === match[1]) {
          this.present.add(entry.name);
        } else {
          await fs.promises.rm(path.join(this.directory, entry.name), { force: true });
        }
      }
      this.dirReady = true;
    })();
    return this.opening;
  }

  has(key: string): boolean {
    return this.dirReady && this.present.has(this.fileName(key));
  }

  fileUrl(key: string): string | null {
    if (!this.has(key)) return null;
    const p = this.filePath(key).replace(/\\/g, '/');
    return p.startsWith('/') ? `file://${p}` : `file:///${p}`;
  }

  async save(key: string, bytes: Uint8Array): Promise<void> {
    await this.open();
    if (await nodeSha256Hex(bytes) !== key.slice(key.lastIndexOf('|') + 1)) return;
    const target = this.filePath(key);
    const part = `${target}.part`;
    await fs.promises.writeFile(part, bytes);
    await fs.promises.rename(part, target);
    this.present.add(this.fileName(key));
  }

  async clear(): Promise<void> {
    await fs.promises.rm(this.directory, { recursive: true, force: true });
    this.present.clear();
    this.dirReady = false;
    this.opening = null;
  }

  async keepOnly(keys: Set<string>): Promise<void> {
    await this.open();
    const keep = new Set(Array.from(keys, (k) => this.fileName(k)));
    const entries = await fs.promises.readdir(this.directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() && !keep.has(entry.name)) {
        try {
          await fs.promises.unlink(path.join(this.directory, entry.name));
        } catch {
          // ignore
        }
        this.present.delete(entry.name);
      }
    }
  }
}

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
