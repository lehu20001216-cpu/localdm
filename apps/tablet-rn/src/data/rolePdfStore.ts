import { Platform } from 'react-native';
import { sha256Hex } from './offlineReaderCache';

/**
 * 生成好的角色本 PDF 单独存一个目录，按「对局 + 角色 + 各页版本」复用。
 *
 * 换角色、换局、角色本内容变了都会得到另一个键，所以旧文件不会被误用；
 * 换另一本剧本或管理员结束本局时整目录删掉（用户定：生成过的 PDF 一起删）。
 */
export interface RolePdfStore {
  /** 命中就返回可以直接打开/分享的同一份文件，不需要重新生成。 */
  find(key: string): Promise<string | null>;
  /** 把刚生成的临时文件收进缓存目录，返回之后可以直接分享的路径。 */
  save(key: string, uri: string, fileName: string, current?: () => boolean): Promise<string>;
  clear(): Promise<void>;
}

const DIRECTORY_NAME = 'LocalDmRolePdf';

function fsModule(): typeof import('expo-file-system') | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-file-system') as typeof import('expo-file-system');
  } catch {
    return null;
  }
}

class ExpoRolePdfStore implements RolePdfStore {
  private root(fs: typeof import('expo-file-system')): import('expo-file-system').Directory {
    return new fs.Directory(fs.Paths.document, DIRECTORY_NAME);
  }

  async find(key: string): Promise<string | null> {
    const fs = fsModule();
    if (!fs) return null;
    try {
      const dir = new fs.Directory(this.root(fs), await sha256Hex(key));
      if (!dir.exists) return null;
      const entries = dir.list();
      for (const entry of entries) {
        if (entry instanceof fs.File && entry.uri.toLowerCase().endsWith('.pdf') && entry.exists) {
          return entry.uri;
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  async save(key: string, uri: string, fileName: string, current?: () => boolean): Promise<string> {
    const fs = fsModule();
    if (!fs) return uri;
    try {
      const dir = new fs.Directory(this.root(fs), await sha256Hex(key));
      if (current && !current()) return uri;
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      const target = new fs.File(dir, sanitize(fileName));
      if (target.exists) target.delete();
      const source = new fs.File(uri);
      source.copy(target);
      // 复制进缓存后临时文件不再需要，避免同一份 PDF 占两份空间。
      try {
        if (source.exists) source.delete();
      } catch {
        // 删不掉临时文件只是多占一点空间。
      }
      return target.uri;
    } catch {
      return uri;
    }
  }

  async clear(): Promise<void> {
    const fs = fsModule();
    if (!fs) return;
    try {
      const dir = this.root(fs);
      if (dir.exists) dir.delete();
    } catch {
      // 删不掉时下次按新键生成，不会用到旧文件。
    }
  }
}

function sanitize(fileName: string): string {
  const cleaned = fileName.replace(/[\\/:*?"<>|]/g, '_').trim();
  return cleaned.length > 0 ? cleaned : '角色本.pdf';
}

let override: RolePdfStore | null = null;

export function setRolePdfStoreForTest(store: RolePdfStore | null): void {
  override = store;
}

export function rolePdfStore(): RolePdfStore {
  if (override) return override;
  if (Platform.OS === 'web') {
    return {
      find: async () => null,
      save: async (_key, uri) => uri,
      clear: async () => {},
    };
  }
  return new ExpoRolePdfStore();
}

export async function clearGeneratedRolePdf(): Promise<void> {
  try {
    await rolePdfStore().clear();
  } catch {
    // 清理失败不挡住结束本局或换本。
  }
}
