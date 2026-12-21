/**
 * 平板离线清单：电脑告诉平板「这台平板该有哪些文件、每份文件现在是什么版本」。
 *
 * 版本由电脑端按「原件哈希 + 输出规格」算出，所以电脑重启、换地址、换一局、
 * 同一本重新开局都还是同一个版本，平板不会再下一遍。
 *
 * 清单里只有本角色自己的东西；被揭秘门槛拦住的和别的角色的角色本不会出现在里面。
 */
export interface PageContentBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ReaderManifestItem {
  path: string;
  version: string;
  /** 电脑直接给出的大小；要现做缩放时给 null，此时按份数算百分比。 */
  size: number | null;
  /** 书页正文外接框（占整页比例）；缺省或不合法时省略，按整页显示。 */
  contentBox?: PageContentBox;
}

export interface ReaderManifest {
  sessionId: string;
  generation: number;
  roleId: string;
  storyTitle: string;
  storyId?: string;
  gameId?: string;
  items: ReaderManifestItem[];
}

function normalizePath(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed.startsWith('/tablet/')) return null;
  if (trimmed.includes('..') || trimmed.includes('\\')) return null;
  return trimmed;
}

function parseContentBox(raw: unknown): PageContentBox | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { x, y, width, height } = raw as Record<string, unknown>;
  const nums = [x, y, width, height];
  if (!nums.every((v): v is number => typeof v === 'number' && Number.isFinite(v))) return undefined;
  const spans: [number, number][] = [[x as number, width as number], [y as number, height as number]];
  if (spans.some(([start, span]) => start < 0 || span <= 0 || start + span > 1)) return undefined;
  return { x: x as number, y: y as number, width: width as number, height: height as number };
}

function buildManifestItem(path: string, version: string, item: Record<string, unknown>): ReaderManifestItem {
  const size = typeof item.size === 'number' && Number.isFinite(item.size) && item.size > 0
    ? Math.trunc(item.size)
    : null;
  const contentBox = parseContentBox(item.contentBox);
  return contentBox ? { path, version, size, contentBox } : { path, version, size };
}

export function parseReaderManifest(raw: unknown): ReaderManifest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const roleId = typeof record.roleId === 'string' ? record.roleId : '';
  if (!roleId) return null;
  const rawItems = Array.isArray(record.items) ? record.items : [];
  const items: ReaderManifestItem[] = [];
  const seen = new Set<string>();
  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const path = typeof item.path === 'string' ? normalizePath(item.path) : null;
    const version = typeof item.version === 'string' ? item.version.trim() : '';
    if (!path || !version || seen.has(path)) continue;
    seen.add(path);
    items.push(buildManifestItem(path, version, item));
  }
  if (!Array.isArray(record.items) || items.length !== record.items.length) return null;
  return {
    sessionId: typeof record.sessionId === 'string' ? record.sessionId : '',
    generation: typeof record.generation === 'number' ? Math.trunc(record.generation) : 0,
    roleId,
    storyId: typeof record.storyId === 'string' ? record.storyId : undefined,
    gameId: typeof record.gameId === 'string' ? record.gameId : undefined,
    storyTitle: typeof record.storyTitle === 'string' ? record.storyTitle : '',
    items,
  };
}

export interface PublicReaderManifest {
  sessionId: string;
  generation: number;
  storyTitle: string;
  storyId?: string;
  packageId?: string;
  gameId?: string;
  publicCoverUrl?: string | null;
  publicHandbookPageCount: number;
  items: ReaderManifestItem[];
}

export function parsePublicReaderManifest(raw: unknown): PublicReaderManifest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.items)) return null;
  const items: ReaderManifestItem[] = [];
  const seen = new Set<string>();
  for (const entry of record.items) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const path = typeof item.path === 'string' ? normalizePath(item.path) : null;
    const version = typeof item.version === 'string' ? item.version.trim() : '';
    if (!path || !version || seen.has(path)) continue;
    // 公开清单绝不允许混入角色本或真相页。
    if (path.startsWith('/tablet/role/') || path.startsWith('/tablet/truth/')) return null;
    seen.add(path);
    items.push(buildManifestItem(path, version, item));
  }
  if (items.length !== record.items.length) return null;
  return {
    sessionId: typeof record.sessionId === 'string' ? record.sessionId : '',
    generation: typeof record.generation === 'number' ? Math.trunc(record.generation) : 0,
    storyTitle: typeof record.storyTitle === 'string' ? record.storyTitle : '',
    storyId: typeof record.storyId === 'string' ? record.storyId : undefined,
    packageId: typeof record.packageId === 'string' ? record.packageId : undefined,
    gameId: typeof record.gameId === 'string' ? record.gameId : undefined,
    publicCoverUrl: typeof record.publicCoverUrl === 'string' ? record.publicCoverUrl : null,
    publicHandbookPageCount: typeof record.publicHandbookPageCount === 'number'
      ? Math.max(0, Math.trunc(record.publicHandbookPageCount))
      : 0,
    items,
  };
}

export function manifestPaths(manifest: ReaderManifest): Set<string> {
  return new Set(manifest.items.map((item) => item.path));
}

export function manifestVersions(manifest: ReaderManifest): Map<string, string> {
  const map = new Map<string, string>();
  for (const item of manifest.items) map.set(item.path, item.version);
  return map;
}

/** 每条都给了大小时给出总字节数；缺一条就返回 null，界面改按份数算百分比。 */
export function manifestTotalBytes(manifest: ReaderManifest): number | null {
  let total = 0;
  for (const item of manifest.items) {
    if (item.size === null) return null;
    total += item.size;
  }
  return total > 0 ? total : null;
}

/** 角色本 / 手册 / 真相 / 线索卡各自的路径数，供下载面板分类显示。 */
export function manifestCategoryCounts(manifest: ReaderManifest): {
  role: number;
  handbook: number;
  truth: number;
  cards: number;
} {
  const counts = { role: 0, handbook: 0, truth: 0, cards: 0 };
  for (const item of manifest.items) {
    if (item.path.startsWith('/tablet/role/')) counts.role += 1;
    else if (item.path.startsWith('/tablet/handbook/')) counts.handbook += 1;
    else if (item.path.startsWith('/tablet/truth/')) counts.truth += 1;
    else if (item.path.startsWith('/tablet/cards/')) counts.cards += 1;
  }
  return counts;
}
