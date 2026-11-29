import { captureTaskIdentity, isTaskIdentityCurrent, type TaskIdentitySource } from './taskIdentity';

type PdfPage = { base64: string; contentType: string };
type ExportResult = { ok: boolean; message: string };

interface PdfExportSource extends TaskIdentitySource {
  readonly rolePageCount: number;
  readonly myRole: { displayName: string } | null;
}

interface PdfExportOperations {
  encode: (buffer: ArrayBufferLike) => string;
  prepare: (fileName: string, pages: readonly PdfPage[]) => Promise<string>;
  publish: (uri: string) => Promise<void>;
  discard: (uri: string) => void | Promise<void>;
}

const stale: ExportResult = { ok: false, message: '对局或角色本材料已变化，已取消导出，请重新同步后重试' };

export async function runRolePdfExport(app: PdfExportSource, ops: PdfExportOperations): Promise<ExportResult> {
  const identity = captureTaskIdentity(app);
  if (!identity?.sessionId || identity.generation === null || !identity.roleId) {
    return { ok: false, message: '连上主持电脑并认领角色后可导出全部角色本 PDF' };
  }
  const current = () => isTaskIdentityCurrent(app, identity);
  const count = app.rolePageCount;
  const roleName = (app.myRole?.displayName ?? identity.roleId).trim() || '角色';
  const fileName = `${roleName}-角色本.pdf`;
  const api = identity.api;
  const baseQuery = `sessionId=${encodeURIComponent(identity.sessionId)}&generation=${identity.generation}&roleId=${encodeURIComponent(identity.roleId)}`;
  let uri: string | null = null;
  let published = false;
  try {
    const initial = await api.get(`/tablet/role/export?${baseQuery}`);
    if (!current() || initial.status === 409) return stale;
    if (initial.status === 404) return { ok: false, message: '电脑不支持安全导出，请同时升级电脑和平板' };
    if (initial.status !== 200) return { ok: false, message: `导出校验失败（状态 ${initial.status}）` };
    const meta = JSON.parse(await initial.text()) as Record<string, unknown>;
    if (!current() || meta.sessionId !== identity.sessionId || meta.generation !== identity.generation ||
        meta.roleId !== identity.roleId || meta.pageCount !== count ||
        typeof meta.claimEpoch !== 'number' || !Number.isSafeInteger(meta.claimEpoch) ||
        typeof meta.transitionEpoch !== 'number' || !Number.isSafeInteger(meta.transitionEpoch) ||
        typeof meta.instanceId !== 'string' || !meta.instanceId) return stale;
    if (!Number.isSafeInteger(count) || count <= 0) return { ok: false, message: '当前角色本没有可导出的原稿页' };
    const query = `${baseQuery}&claimEpoch=${meta.claimEpoch}&transitionEpoch=${meta.transitionEpoch}&instanceId=${encodeURIComponent(meta.instanceId)}`;
    const verify = async () => {
      if (!current()) return false;
      const response = await api.get(`/tablet/role/export?${query}`);
      if (!current() || response.status !== 200) return false;
      const confirmed = JSON.parse(await response.text()) as Record<string, unknown>;
      return current() && confirmed.sessionId === identity.sessionId && confirmed.generation === identity.generation &&
        confirmed.roleId === identity.roleId && confirmed.claimEpoch === meta.claimEpoch &&
        confirmed.transitionEpoch === meta.transitionEpoch && confirmed.instanceId === meta.instanceId &&
        confirmed.pageCount === count;
    };
    const pages: PdfPage[] = [];
    for (let n = 1; n <= count; n++) {
      if (!current()) return stale;
      const response = await api.get(`/tablet/role/export/${n}?${query}`, 30000);
      if (!current() || response.status === 409) return stale;
      const contentType = response.headers.get('content-type') ?? '';
      if (response.status !== 200 || !contentType.startsWith('image/')) {
        return { ok: false, message: `读取第 ${n} 页原稿失败（状态 ${response.status}）` };
      }
      const buffer = await response.arrayBuffer();
      if (!current()) return stale;
      if (buffer.byteLength === 0) return { ok: false, message: `第 ${n} 页原稿为空` };
      pages.push({ base64: ops.encode(buffer), contentType });
    }

    // 本地轮询可能尚未观察到换局，生成及发布之前都向服务器复核同一份完整身份。
    if (!await verify() || !current()) return stale;
    uri = await ops.prepare(fileName, pages);
    if (!await verify() || !current()) return stale;
    await ops.publish(uri);
    published = true;
    return { ok: true, message: `已生成 ${fileName}（共 ${count} 页）` };
  } catch (error) {
    return current() ? { ok: false, message: `导出 PDF 失败：${String(error)}` } : stale;
  } finally {
    if (uri && !published) {
      try { await ops.discard(uri); } catch { /* 尽力清理未发布的临时文件。 */ }
    }
  }
}
