import { captureTaskIdentity, isTaskIdentityCurrent, type TaskIdentitySource } from './taskIdentity';
import type { InkStroke } from './readerNotes';

export type PdfPage = {
  base64: string;
  contentType: string;
  strokes?: readonly InkStroke[];
  notes?: readonly string[];
};
type ExportResult = { ok: boolean; message: string; cancelled?: boolean; uri?: string };

export interface RolePdfProgress {
  /** 已经取到并排进 PDF 的页数（1 起）。 */
  page: number;
  total: number;
}

export interface PdfExportSource extends TaskIdentitySource {
  readonly rolePageCount: number;
  readonly openedPages?: number;
  readonly myRole: { displayName: string } | null;
  /** 离线清单：复用键要按每页版本算；旧电脑没有清单时不做复用。 */
  readonly readerManifest?: { readonly gameId?: string; readonly items: ReadonlyArray<{ path: string; version: string }> } | null;
}

interface PdfExportOperations {
  /** Opt-in, one-time share of the locally annotated, already opened pages only. */
  annotate?: (page: number, source: PdfPage) => Promise<PdfPage>;
  encode: (buffer: ArrayBufferLike) => string;
  prepare: (fileName: string, pages: readonly PdfPage[]) => Promise<string>;
  publish: (uri: string) => Promise<void>;
  discard: (uri: string) => void | Promise<void>;
  /** 已经按同一个键生成过的同一份文件；有就直接打开它，不重新生成。 */
  findCached?: (key: string) => Promise<string | null>;
  /** 把刚生成的文件按「对局 + 角色 + 各页版本」收好，返回下次可直接打开的路径。 */
  saveCached?: (key: string, uri: string, current: () => boolean) => Promise<string>;
  /** 用户点了取消：不再继续取页、排版或分享。 */
  isCancelled?: () => boolean;
  /** 每页真实进度回调；进度就是实际已取到的页数，不是动画。 */
  onProgress?: (progress: RolePdfProgress) => void;
  /** 生成完是否立刻弹出分享面板；false 时只生成，等用户点「保存或分享」。 */
  shareFile?: boolean;
}

function sameRolePages(app: PdfExportSource, meta: Record<string, unknown>): boolean {
  const manifest = app.readerManifest;
  if (!manifest) return true; // 旧电脑仍按导出端的身份、页数和代次复核，绝不复用。
  if (manifest.gameId && meta.gameId !== manifest.gameId) return false;
  const versions = meta.roleVersions;
  if (!Array.isArray(versions)) return !manifest.gameId;
  const pages = new Map(manifest.items.map(item => [item.path, item.version]));
  return versions.length === app.rolePageCount &&
    versions.every((version, i) => pages.get('/tablet/role/source/' + (i + 1)) === version);
}

export function isShareCancellation(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === 'ERR_CANCELED' || code === 'ERR_CANCELLED' || code === 'ERR_SHARING_CANCELLED';
}

const stale: ExportResult = { ok: false, message: '对局或角色本材料已变化，已取消导出，请重新同步后重试' };
const cancelled: ExportResult = { ok: false, cancelled: true, message: '已取消导出' };

/**
 * 导出角色本 PDF：先向电脑复核身份，再逐页取原稿。
 *
 * 进度按实际页数回调；取消后不再继续，未发布的临时文件删掉。
 * 生成好的文件按「对局 + 角色 + 各页版本」复用：同一份再点一次直接打开，换局、换角色、
 * 角色本内容变了才会重新生成。
 */
export async function runRolePdfExport(app: PdfExportSource, ops: PdfExportOperations): Promise<ExportResult> {
  const identity = captureTaskIdentity(app);
  if (!identity?.sessionId || identity.generation === null || !identity.roleId) {
    return { ok: false, message: '连上主持电脑并认领角色后可导出全部角色本 PDF' };
  }
  const cacheKey = rolePdfCacheKey(app, identity, app.readerManifest);
  const count = app.rolePageCount;
  const outputCount = ops.annotate ? app.openedPages ?? 0 : count;
  if (ops.annotate && (!Number.isSafeInteger(outputCount) || outputCount < 1 || outputCount > count || ops.shareFile === false)) {
    return { ok: false, message: '请先拆封角色本，再分享已拆页的本机批注' };
  }
  const current = () => isTaskIdentityCurrent(app, identity) &&
    (!ops.annotate || (app.openedPages ?? 0) >= outputCount) &&
    rolePdfCacheKey(app, identity, app.readerManifest) === cacheKey;
  const stopped = () => ops.isCancelled?.() === true;
  const roleName = (app.myRole?.displayName ?? identity.roleId).trim() || '角色';
  const fileName = `${roleName}-${ops.annotate ? '本机批注' : '角色本'}.pdf`;
  const api = identity.api;
  const baseQuery = `sessionId=${encodeURIComponent(identity.sessionId)}&generation=${identity.generation}&roleId=${encodeURIComponent(identity.roleId)}`;
  let uri: string | null = null;
  let published = false;
  const finish = async (file: string): Promise<ExportResult> => {
    if (ops.annotate) {
      try { await ops.publish(file); }
      catch (error) {
        return isShareCancellation(error) ? cancelled : { ok: false, message: '批注分享失败，请重试' };
      }
      // Private notes never become the default PDF; the finally block removes this temporary file.
      return { ok: true, message: '已打开批注分享面板' };
    }
    published = true;
    if (ops.shareFile !== false) {
      try { await ops.publish(file); }
      catch (error) {
        if (!isShareCancellation(error)) return { ok: false, message: '分享失败，文件已保留，请重试', uri: file };
      }
    }
    return { ok: true, message: 'PDF 已生成', uri: file };
  };
  try {
    const initial = await api.get(`/tablet/role/export?${baseQuery}`);
    if (!current() || initial.status === 409) return stale;
    if (initial.status === 404) return { ok: false, message: '电脑不支持安全导出，请同时升级电脑和平板' };
    if (initial.status !== 200) return { ok: false, message: `导出校验失败（状态 ${initial.status}）` };
    const meta = JSON.parse(await initial.text()) as Record<string, unknown>;
    if (!sameRolePages(app, meta) || !current() || meta.sessionId !== identity.sessionId || meta.generation !== identity.generation ||
        meta.roleId !== identity.roleId || meta.pageCount !== count ||
        typeof meta.claimEpoch !== 'number' || !Number.isSafeInteger(meta.claimEpoch) ||
        typeof meta.transitionEpoch !== 'number' || !Number.isSafeInteger(meta.transitionEpoch) ||
        typeof meta.instanceId !== 'string' || !meta.instanceId) return stale;
    if (!Number.isSafeInteger(count) || count <= 0) return { ok: false, message: '当前角色本没有可导出的原稿页' };
    if (ops.annotate) {
      // The unannotated export is deliberately allowed to fetch the complete manuscript.
      // For annotations, also require the host's current unsealed prefix before fetching images.
      const book = await api.json('/tablet/role/book');
      if (!current() || !book || book.roleId !== identity.roleId ||
          typeof book.openedPages !== 'number' || !Number.isSafeInteger(book.openedPages) ||
          book.openedPages < outputCount) return stale;
      if (stopped()) return cancelled;
    }
    const query = `${baseQuery}&claimEpoch=${meta.claimEpoch}&transitionEpoch=${meta.transitionEpoch}&instanceId=${encodeURIComponent(meta.instanceId)}`;
    const verify = async () => {
      if (!current()) return false;
      const response = await api.get(`/tablet/role/export?${query}`);
      if (!current() || response.status !== 200) return false;
      const confirmed = JSON.parse(await response.text()) as Record<string, unknown>;
      return current() && sameRolePages(app, confirmed) && confirmed.sessionId === identity.sessionId && confirmed.generation === identity.generation &&
        confirmed.roleId === identity.roleId && confirmed.claimEpoch === meta.claimEpoch &&
        confirmed.transitionEpoch === meta.transitionEpoch && confirmed.instanceId === meta.instanceId &&
        confirmed.pageCount === count;
    };

    // 同一份已经生成过：仍然先向电脑复核身份，只是不再逐页取图、不再重新排版。
    if (!ops.annotate && cacheKey && ops.findCached) {
      const cached = await ops.findCached(cacheKey);
      if (!current()) return stale;
      if (stopped()) return cancelled;
      if (cached) {
        if (!await verify() || !current()) return stale;
        if (stopped()) return cancelled;
        return await finish(cached);
      }
    }

    const pages = new Array<PdfPage>(outputCount);
    let nextPage = 1;
    let completedCount = 0;
    let failure: ExportResult | null = null;
    const worker = async (): Promise<void> => {
      while (!failure) {
        const n = nextPage++;
        if (n > outputCount) return;
        if (!current()) { failure = stale; return; }
        if (stopped()) { failure = cancelled; return; }
        const response = await api.get(`/tablet/role/export/${n}?${query}`, 30000);
        if (failure) return;
        if (!current() || response.status === 409) { failure = stale; return; }
        if (stopped()) { failure = cancelled; return; }
        const contentType = response.headers.get('content-type') ?? '';
        if (response.status !== 200 || !contentType.startsWith('image/')) {
          failure = { ok: false, message: `读取第 ${n} 页原稿失败（状态 ${response.status}）` };
          return;
        }
        const buffer = await response.arrayBuffer();
        if (failure) return;
        if (stopped()) { failure = cancelled; return; }
        if (!current()) { failure = stale; return; }
        if (buffer.byteLength === 0) {
          failure = { ok: false, message: `第 ${n} 页原稿为空` };
          return;
        }
        const source: PdfPage = { base64: ops.encode(buffer), contentType };
        const annotated = ops.annotate ? await ops.annotate(n, source) : source;
        if (failure) return;
        if (!current()) { failure = stale; return; }
        if (stopped()) { failure = cancelled; return; }
        pages[n - 1] = annotated;
        completedCount += 1;
        ops.onProgress?.({ page: completedCount, total: outputCount });
      }
    };
    const workerCount = outputCount <= 3 ? 1 : Math.min(3, outputCount);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    if (failure) return failure;

    // 本地轮询可能尚未观察到换局，生成及发布之前都向服务器复核同一份完整身份。
    if (!await verify() || !current()) return stale;
    if (stopped()) return cancelled;
    uri = await ops.prepare(fileName, pages);
    if (stopped()) return cancelled;
    if (!await verify() || !current()) return stale;
    if (stopped()) return cancelled;
    if (!ops.annotate && ops.saveCached) {
      // 无清单也收进统一的清理目录，但绝不查找复用。
      try { uri = await ops.saveCached(cacheKey ?? 'single:' + uri, uri, () => current() && !stopped()); }
      catch { /* 存储暂不可用时仍可分享已生成的原稿。 */ }
    }
    if (!current()) return stale;
    if (stopped()) return cancelled;
    return await finish(uri);
  } catch {
    return current() ? { ok: false, message: '导出 PDF 失败，请重试' } : stale;
  } finally {
    if (uri && !published) {
      try { await ops.discard(uri); } catch { /* 尽力清理未发布的临时文件。 */ }
    }
  }
}

/**
 * 复用键：局号 + 同本重开轮次 + 角色 + 该角色每一页的版本。清单没到的旧电脑退化成每次重新生成。
 */
export function rolePdfCacheKey(
  app: { readonly myRoleId: string | null; readonly sessionId: string | null; readonly rolePageCount?: number },
  identity: { readonly roleId: string | null },
  manifest?: { readonly gameId?: string; readonly items: ReadonlyArray<{ path: string; version: string }> } | null,
): string | null {
  if (!manifest || !app.sessionId) return null;
  const roleId = identity.roleId ?? app.myRoleId ?? '';
  const pages = (manifest?.items ?? [])
    .filter((item) => /^\/tablet\/role\/source\/\d+$/.test(item.path))
    .slice()
    .sort((a, b) => {
      const left = Number(a.path.slice(a.path.lastIndexOf('/') + 1));
      const right = Number(b.path.slice(b.path.lastIndexOf('/') + 1));
      return left - right;
    })
    .map((item) => `${item.path}@${item.version}`);
  if (!roleId || !pages.length || (app.rolePageCount !== undefined && app.rolePageCount !== pages.length)) return null;
  return JSON.stringify([app.sessionId, manifest.gameId, roleId, pages]);
}

/**
 * 分享前复核身份：与生成开始时同一套校验（对局、代次、角色、页数、任务身份）。
 * 换了局或材料变了就不能把旧那份再打开。
 */
export async function verifyRolePdfIdentity(app: PdfExportSource): Promise<{ ok: boolean; message: string }> {
  const identity = captureTaskIdentity(app);
  if (!identity?.sessionId || identity.generation === null || !identity.roleId) {
    return { ok: false, message: '连上主持电脑并认领角色后可导出全部角色本 PDF' };
  }
  const api = identity.api;
  const count = app.rolePageCount;
  const query = `sessionId=${encodeURIComponent(identity.sessionId)}&generation=${identity.generation}&roleId=${encodeURIComponent(identity.roleId)}`;
  try {
    const response = await api.get(`/tablet/role/export?${query}`);
    if (!isTaskIdentityCurrent(app, identity)) return { ok: false, message: stale.message };
    if (response.status === 409) return { ok: false, message: stale.message };
    if (response.status !== 200) return { ok: false, message: `导出校验失败（状态 ${response.status}）` };
    const meta = JSON.parse(await response.text()) as Record<string, unknown>;
    if (!sameRolePages(app, meta) || !isTaskIdentityCurrent(app, identity) || meta.sessionId !== identity.sessionId ||
        meta.generation !== identity.generation || meta.roleId !== identity.roleId ||
        meta.pageCount !== count) {
      return { ok: false, message: stale.message };
    }
    return { ok: true, message: '' };
  } catch {
    return { ok: false, message: '连不上电脑，暂时不能分享这份 PDF' };
  }
}
