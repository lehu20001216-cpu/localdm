import { Platform } from 'react-native';
import { sha256Hex } from './offlineReaderCache';

export interface CardStore {
  readonly supported: boolean;
  open(): Promise<void>;
  has(key: string): boolean;
  fileUrl(key: string): string | null;
  save(key: string, bytes: Uint8Array): Promise<void>;
  keepOnly(keys: Set<string>): Promise<void>;
  clear(): Promise<void>;
}

function encodeKeyBase64Url(key: string): string {
  const utf8 = new TextEncoder().encode(key);
  let binary = '';
  for (let i = 0; i < utf8.length; i++) {
    binary += String.fromCharCode(utf8[i]!);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(utf8).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export class MemoryCardStore implements CardStore {
  readonly supported = false;
  async open(): Promise<void> {}
  has(): boolean {
    return false;
  }
  fileUrl(): string | null {
    return null;
  }
  async save(): Promise<void> {}
  async keepOnly(): Promise<void> {}
  async clear(): Promise<void> {}
}

class ExpoFileCardStore implements CardStore {
  readonly supported = true;
  private dirUri: string | null = null;
  private opening: Promise<void> | null = null;
  private readonly present = new Set<string>();

  constructor(private readonly fixedDirectory: string | null = null) {}

  private get fsMod() {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-file-system') as typeof import('expo-file-system');
  }

  private fileName(key: string): string {
    const hash = key.slice(key.lastIndexOf('|') + 1);
    return `v2-${hash}-${encodeKeyBase64Url(key)}`;
  }

  async open(): Promise<void> {
    if (this.opening) return this.opening;
    this.opening = (async () => {
      const { Directory, File, Paths } = this.fsMod;
      const dir = this.fixedDirectory
        ? new Directory(this.fixedDirectory)
        : new Directory(Paths.document, 'LocalDmCards');
      if (!dir.exists) {
        dir.create({ intermediates: true, idempotent: true });
      }
      this.present.clear();
      for (const item of dir.list()) {
        if (!(item instanceof File)) continue;
        const match = /^v2-([0-9a-f]{64})-/.exec(item.name);
        try {
          if (match && !item.name.endsWith('.part') && await sha256Hex(await item.bytes()) === match[1]) {
            this.present.add(item.name);
          } else {
            item.delete();
          }
        } catch { /* 未验证文件不进入 present。 */ }
      }
      this.dirUri = dir.uri;
    })();
    return this.opening;
  }

  has(key: string): boolean {
    return this.dirUri !== null && this.present.has(this.fileName(key));
  }

  fileUrl(key: string): string | null {
    if (!this.has(key) || !this.dirUri) return null;
    const { File } = this.fsMod;
    return new File(this.dirUri, this.fileName(key)).uri;
  }

  async save(key: string, bytes: Uint8Array): Promise<void> {
    await this.open();
    if (!this.dirUri) return;
    const { File } = this.fsMod;
    const name = this.fileName(key);
    const hash = key.slice(key.lastIndexOf('|') + 1);
    if (!/^[0-9a-f]{64}$/.test(hash) || await sha256Hex(bytes) !== hash) return;
    const target = new File(this.dirUri, name);
    const part = new File(this.dirUri, `${name}.part`);
    if (part.exists) {
      try {
        part.delete();
      } catch {
        // ignore
      }
    }
    part.create({ overwrite: true });
    await part.write(bytes);
    if (target.exists) {
      try {
        target.delete();
      } catch {
        // ignore
      }
    }
    await part.move(target);
    this.present.add(name);
  }

  async clear(): Promise<void> {
    await this.open();
    if (this.dirUri) {
      const dir = new this.fsMod.Directory(this.dirUri);
      if (dir.exists) dir.delete();
    }
    this.present.clear();
    this.dirUri = null;
    this.opening = null;
  }

  async keepOnly(keys: Set<string>): Promise<void> {
    await this.open();
    if (!this.dirUri) return;
    const { Directory, File } = this.fsMod;
    const keep = new Set(Array.from(keys, (k) => this.fileName(k)));
    const dir = new Directory(this.dirUri);
    for (const item of dir.list()) {
      if (item instanceof File && !keep.has(item.name)) {
        try {
          item.delete();
        } catch {
          // ignore
        }
        this.present.delete(item.name);
      }
    }
  }
}

let customCardStoreFactory: ((dir: string) => CardStore) | null = null;

export function setCardStoreFactoryForTest(factory: ((dir: string) => CardStore) | null): void {
  customCardStoreFactory = factory;
}

export function createCardStore(fixedDirectory?: string | null): CardStore {
  if (fixedDirectory && customCardStoreFactory) {
    return customCardStoreFactory(fixedDirectory);
  }
  if (Platform.OS === 'web') {
    return new MemoryCardStore();
  }
  return new ExpoFileCardStore(fixedDirectory ?? null);
}
