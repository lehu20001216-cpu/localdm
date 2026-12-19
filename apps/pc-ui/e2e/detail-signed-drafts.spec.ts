import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { waitForLayoutSettle } from './helpers/geometry'

const BURYME_PKG_PATH = 'C:/Users/ASUS/AppData/Local/LocalDm/packages/pkg-37327a10beae-1.json'
const BURYME_ASSETS_ROOT = 'C:/Users/ASUS/AppData/Local/LocalDm/assets/b2e11e139138101fabedb7cc9ca6af5fe3de3ad14d4df8084afb6e9bfe5a27e7'
const BURYME_COVER_PATH = `${BURYME_ASSETS_ROOT}/cover-candidates/47f043802602427aad4e797110c45077c82c0f0b65976dce5dc5dbc29610699e.jpg`
const COMPARE_OUT_DIR = 'D:/2/dev/dm/.local/design/第二版/实现对照-详情'

const DISPOSITION_NAMES = [
  'Pending',
  'Handbook',
  'Role',
  'ClueCard',
  'Errata',
  'BgmTracklist',
  'BgmUsage',
  'Audio',
  'ReferenceLink',
  'CoverCandidate',
  'Excluded',
] as const

const DISPOSITION_LABELS: Record<string, string> = {
  Pending: '待定用途',
  Handbook: '手册',
  Role: '角色本',
  ClueCard: '线索卡',
  Errata: '勘误',
  BgmTracklist: '歌单',
  BgmUsage: '歌单用法',
  Audio: '音频',
  ReferenceLink: '参考链接',
  CoverCandidate: '封面候选',
  Excluded: '被排除',
}

function loadBuryMePreview() {
  if (!fs.existsSync(BURYME_PKG_PATH)) {
    throw new Error(`未找到真实剧本包：${BURYME_PKG_PATH}`)
  }
  const raw = JSON.parse(fs.readFileSync(BURYME_PKG_PATH, 'utf-8'))
  const inv = raw.ImportInventory
  const entries = (inv?.Entries ?? []).map((e: Record<string, unknown>) => {
    const rel = String(e.RelativePath ?? '')
    const leaf = rel.split('/').filter(Boolean).pop() ?? rel
    const dispIdx = typeof e.Disposition === 'number' ? e.Disposition : 0
    const dispName = DISPOSITION_NAMES[dispIdx] ?? String(e.Disposition ?? 'Pending')
    const dup = Array.isArray(e.DuplicateSources) && e.DuplicateSources.length > 0 ? e.DuplicateSources.map(String) : null
    return {
      fileName: leaf,
      relativePath: rel,
      disposition: dispName,
      dispositionLabel: DISPOSITION_LABELS[dispName] ?? dispName,
      reason: String(e.Reason ?? ''),
      ...(dup ? { duplicateSources: dup } : {}),
      ...(typeof e.AssignedRoleId === 'string' ? { assignedRoleId: e.AssignedRoleId } : {}),
      ...(e.IsUnused ? { isUnused: true } : {}),
    }
  })

  const errataDocuments = (inv?.ErrataDocuments ?? []).map((e: Record<string, unknown>) => ({
    title: String(e.Title ?? '官方勘误'),
    plainText: String(e.PlainText ?? ''),
    relativePath: String(e.SourceRelativePath ?? ''),
  }))

  const roles = (raw.Roles ?? []).map((r: Record<string, unknown>, idx: number) => {
    const roleId = String(r.RoleId ?? `角色 ${idx + 1}`)
    const intro = raw.Tablet?.PublicRoleIntroductions?.[roleId]
    return {
      name: roleId,
      description: typeof intro?.Description === 'string' ? intro.Description : null,
    }
  })

  const phases = (raw.Phases ?? []).map((p: Record<string, unknown>, idx: number) => ({
    title: String(p.Title ?? `流程环节 ${idx + 1}`),
  }))

  return {
    key: {
      packageId: String(raw.PackageId ?? 'buryme'),
      packageVersion: String(raw.Version ?? '1'),
      identity: String(raw.Identity ?? 'a'.repeat(64)),
    },
    title: String(raw.Title ?? '请将我深埋'),
    playerCount: Number(raw.PlayerCount ?? 6),
    canStart: true,
    materialCount: Array.isArray(raw.Materials) ? raw.Materials.length : 0,
    synopsis: typeof raw.PublicSynopsis?.Text === 'string' ? raw.PublicSynopsis.Text.trim() : null,
    roles,
    phases,
    importInventory: inv
      ? {
          folderFileCount: Number(inv.FolderFileCount ?? 0),
          uniqueZipMemberCount: Number(inv.UniqueZipMemberCount ?? 0),
          entries,
        }
      : null,
    errataDocuments: errataDocuments.length > 0 ? errataDocuments : null,
    bgmSummary: null,
  }
}

function loadBuryMeRoleImageRelPaths(): (string | null)[] {
  const raw = JSON.parse(fs.readFileSync(BURYME_PKG_PATH, 'utf-8'))
  const tabletAssets = (raw.Tablet?.Assets ?? {}) as Record<string, { RelativePath?: string }>
  return (raw.Roles ?? []).map((r: Record<string, unknown>, idx: number) => {
    const roleId = String(r.RoleId ?? `角色 ${idx + 1}`)
    const intro = raw.Tablet?.PublicRoleIntroductions?.[roleId]
    const imageAssetId = typeof intro?.ImageAssetId === 'string' ? intro.ImageAssetId : ''
    return imageAssetId ? tabletAssets[imageAssetId]?.RelativePath ?? null : null
  })
}

let cachedCoverDataUrl: string | null = null
function loadBuryMeCoverDataUrl(): string {
  if (cachedCoverDataUrl) return cachedCoverDataUrl
  if (!fs.existsSync(BURYME_COVER_PATH)) {
    throw new Error(`未找到真实封面图：${BURYME_COVER_PATH}`)
  }
  const buf = fs.readFileSync(BURYME_COVER_PATH)
  cachedCoverDataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`
  return cachedCoverDataUrl
}

async function bootDetailHarness(
  page: Page,
  previewData: ReturnType<typeof loadBuryMePreview>,
  options?: {
    bgmSummary?: {
      tracks: Array<{ order: number; title: string; artist: string | null; matchedAudioPath: string | null; usedInPhases: string[]; isUnused: boolean }>
      unmatchedTrackTitles: string[]
    } | null
    withTablet?: boolean
    withTakeoverPin?: boolean
    withFirewallBlocked?: boolean
  },
) {
  const roleImageRelPaths = loadBuryMeRoleImageRelPaths()
  const roleHashes = roleImageRelPaths.map((rel, idx) =>
    rel ? `b00000000000000000000000000000000000000000000000000000000000000${idx}` : null,
  )
  const hashToPath = new Map<string, string>()
  roleImageRelPaths.forEach((rel, idx) => {
    const h = roleHashes[idx]
    if (rel && h) hashToPath.set(h, path.join(BURYME_ASSETS_ROOT, rel))
  })
  const coverDataUrl = loadBuryMeCoverDataUrl()

  await page.route('**/*', async route => {
    const u = new URL(route.request().url())
    if (u.origin === 'https://paletale.local' && u.pathname.startsWith('/seat-image/')) {
      const hash = u.pathname.slice('/seat-image/'.length)
      const fullPath = hashToPath.get(hash) ?? ''
      if (fullPath && fs.existsSync(fullPath)) {
        await route.fulfill({ status: 200, contentType: 'image/png', body: fs.readFileSync(fullPath) })
      } else {
        await route.abort()
      }
    } else if (u.origin === 'https://paletale.local') {
      const target = 'http://127.0.0.1:4173' + u.pathname + u.search
      const res = await page.request.get(target)
      await route.fulfill({ status: res.status(), headers: res.headers(), body: await res.body() })
    } else if (u.origin === 'http://127.0.0.1:4173') {
      await route.continue()
    } else {
      await route.abort()
    }
  })

  const previewPayload = {
    ...previewData,
    bgmSummary: options?.bgmSummary ?? previewData.bgmSummary,
  }

  await page.addInitScript(({ preview, opts, coverUrl, hashes }) => {
    const epoch = '77777777-7777-4777-8777-777777777777'
    let revision = 1
    const roleNames = preview.roles.map((r: { name: string }) => r.name)
    const row = {
      key: preview.key,
      title: preview.title,
      playerCount: preview.playerCount,
      canStart: preview.canStart,
      lastPlayedAt: null,
      coverUrl,
      accentColor: null,
    }
    const introReview = {
      key: preview.key,
      synopsisText: preview.synopsis,
      synopsisStatus: 'confirmed',
      synopsisSources: [],
      clueSources: [],
      roles: preview.roles.map((r: { name: string; description: string | null }, idx: number) => ({
        roleId: r.name,
        displayName: r.name,
        description: r.description,
        status: 'confirmed',
        imageUrl: hashes[idx] ? `/seat-image/${hashes[idx]}` : null,
        sources: [],
      })),
    }
    const tablet = opts?.withTablet
      ? {
          running: true,
          summary: '4 / 6',
          status: '已开',
          error: null,
          localUrl: 'http://192.168.1.20:5188/',
          joinedRoles: roleNames.slice(0, 4),
          addresses: ['http://192.168.1.20:5188/', 'http://10.0.4.18:5188/', 'http://198.18.0.1:5188/'],
          addressItems: [
            { url: 'http://192.168.1.20:5188/', kind: 'wifi', adapterName: 'Wi-Fi', hasGateway: true, rank: 0, recommended: true },
            { url: 'http://10.0.4.18:5188/', kind: 'ethernet', adapterName: '以太网', hasGateway: true, rank: 1, recommended: false },
            { url: 'http://198.18.0.1:5188/', kind: 'virtual', adapterName: '虚拟网卡', hasGateway: false, rank: 2, recommended: false },
          ],
          selectedAddress: 'http://192.168.1.20:5188/',
          roles: roleNames.map((label: string, idx: number) => ({ label, admin: idx === 0, cards: [] })),
          seats: roleNames.map((name: string, idx: number) => ({
            roleId: name,
            name,
            image: hashes[idx] ?? null,
            joined: idx < 4,
            holding: false,
            device: idx < 4 ? `${name} 的平板` : null,
            deviceId: idx < 4 ? `dev-${idx}` : null,
            admin: idx === 0,
            online: idx < 4,
          })),
          grantStatus: '',
          qrCodeDataUrl: null,
          devices: roleNames.slice(0, 4).map((roleName: string, idx: number) => ({
            id: `dev-${idx}`,
            label: `${roleName} 的平板`,
            roleName,
            admin: idx === 0,
            online: true,
          })),
          takeoverPin: opts?.withTakeoverPin
            ? {
                activePin: '382914',
                countdown: '04:32',
                statusText: '接管码有效',
                isActive: true,
                isLockedOut: false,
                remainingAttempts: 5,
              }
            : {
                activePin: '',
                countdown: '',
                statusText: '管理员平板离线时可生成接管码',
                isActive: false,
                isLockedOut: false,
                remainingAttempts: 5,
              },
          firewall: opts?.withFirewallBlocked
            ? {
                state: 'BlockedOrMissing',
                statusText: '防火墙没放行端口 5188',
                hintText: '请在 Windows 防火墙中放行 TCP 5188',
                commandText: 'netsh advfirewall firewall add rule name="Paletale" dir=in action=allow protocol=TCP localport=5188',
                isBusy: false,
                canConfigure: true,
              }
            : {
                state: 'Ready',
                statusText: '端口 5188 已放行',
                hintText: '',
                commandText: '',
                isBusy: false,
                canConfigure: false,
              },
        }
      : null

    const state = {
      page: 'library',
      session: {
        hasSession: false, sessionId: null, revision: 1, state: 'Prepared', label: '',
        title: preview.title, phaseTitle: '', guidance: '', status: '', statusIsSuccess: true,
        phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [],
        revealedText: null, restartWarning: null, actions: [],
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: false, canSend: false,
        dictationAvailable: false, isListening: false, dictationHint: '', inputText: '',
        status: '', contextUsage: '', pendingCorrection: null, messages: [], actions: [],
      },
      setup: {
        modelId: 'claude/sonnet-5.5', voiceId: 'zh-CN-XiaoxiaoNeural', autoRead: false,
        lightTheme: false, zoom: 1, contextTokens: 32768, busy: false, discovering: false,
        status: '', models: [], voices: [], lastSelectedPackageId: null,
      },
      wizard: null,
      tablet,
    }

    const listeners = new Set<(e: MessageEvent) => void>()
    const reply = (msg: { requestId: string; epoch: string; revision: number }, data: unknown) => {
      queueMicrotask(() => {
        const evt = new MessageEvent('message', {
          data: { version: 1, requestId: msg.requestId, epoch: msg.epoch, revision: msg.revision, ok: true, data },
        })
        listeners.forEach(fn => fn(evt))
      })
    }

    const wv = {
      addEventListener: (type: string, fn: (e: MessageEvent) => void) => {
        if (type === 'message') listeners.add(fn)
      },
      removeEventListener: (type: string, fn: (e: MessageEvent) => void) => {
        if (type === 'message') listeners.delete(fn)
      },
      postMessage: (msg: { command: string; requestId: string; epoch: string; revision: number }) => {
        if (msg.command === 'state.get') reply(msg, state)
        else if (msg.command === 'library.list') reply(msg, [row])
        else if (msg.command === 'library.preview') reply(msg, preview)
        else if (msg.command === 'library.intro-review') reply(msg, introReview)
        else reply(msg, { accepted: true, command: msg.command })
      },
    }
    Object.defineProperty(window, '__paletaleMode', { value: 'shell', writable: false })
    Object.defineProperty(window, '__paletaleContext', { value: Object.freeze({ epoch, revision }), writable: false })
    Object.defineProperty(window, 'chrome', { value: { webview: wv }, configurable: true })
  }, { preview: previewPayload, opts: options ?? {}, coverUrl: coverDataUrl, hashes: roleHashes })

  await page.goto('https://paletale.local/')
  await page.waitForSelector('[data-testid="shelf-detail-source"]', { timeout: 10000 })
}

const TARGET_PROJECTS = new Set(['desktop-1920x1032', 'desktop-1536x816'])

function sizeTagForProject(projectName: string): string {
  return projectName.replace(/^desktop-/, '')
}

test.describe('详情页与连接平板已签字设计稿验收（请将我深埋）', () => {
  test.beforeEach(({ }, testInfo) => {
    test.skip(!TARGET_PROJECTS.has(testInfo.project.name), '仅在 desktop-1920x1032 与 desktop-1536x816 采集签字稿双尺寸对照图')
    fs.mkdirSync(COMPARE_OUT_DIR, { recursive: true })
  })

  test('采集概览、勘误、BGM、导入清单与连接平板截图并核对不换行/无截断', async ({ page }, testInfo) => {
    const tag = sizeTagForProject(testInfo.project.name)
    const preview = loadBuryMePreview()

    // 1. 概览 + 官方勘误阅读层 + 导入清单 + BGM 空态
    await bootDetailHarness(page, preview, { withTablet: true, withTakeoverPin: true, withFirewallBlocked: true })
    await page.getByTestId('shelf-detail-source').click()
    await waitForLayoutSettle(page)
    await page.evaluate(async () => {
      await Promise.all(
        Array.from(document.querySelectorAll('.dt img')).map(img =>
          (img as HTMLImageElement).complete
            ? Promise.resolve()
            : new Promise(resolve => {
                img.addEventListener('load', resolve, { once: true })
                img.addEventListener('error', resolve, { once: true })
              }),
        ),
      )
    })

    // 校验概览简介完整显示（无溢出截断）
    const synBox = await page.getByTestId('preview-intro-text-synopsis').evaluate(el => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      textLen: (el.textContent ?? '').length,
    }))
    expect(synBox.textLen).toBeGreaterThan(50)
    expect(synBox.scrollHeight).toBeLessThanOrEqual(synBox.clientHeight + 2)

    // 校验标签顺序
    const tabLabels = await page.locator('.dt .tabs button').allTextContents()
    expect(tabLabels.map(t => t.trim())).toEqual(['概览', '角色', '流程', 'BGM', '导入清单', '原件'])

    // 打开官方勘误阅读层并截图
    await page.getByTestId('errata-trigger').click()
    await waitForLayoutSettle(page)
    await page.screenshot({ path: path.join(COMPARE_OUT_DIR, `impl-errata-${tag}.png`) })
    await expect(page.getByTestId('errata-section')).toHaveScreenshot('detail-errata.png', { animations: 'disabled' })
    await page.getByRole('button', { name: '关闭勘误' }).click()

    // 导入清单（真实《请将我深埋》151 条数据）
    await page.getByRole('tab', { name: '导入清单' }).click()
    await waitForLayoutSettle(page)
    await page.screenshot({ path: path.join(COMPARE_OUT_DIR, `impl-inventory-${tag}.png`) })
    await expect(page.getByTestId('inventory-panel')).toHaveScreenshot('detail-inventory.png', { animations: 'disabled' })

    // BGM 空态（真实包 Tracks 为空）
    await page.getByRole('tab', { name: 'BGM' }).click()
    await waitForLayoutSettle(page)
    await page.screenshot({ path: path.join(COMPARE_OUT_DIR, `impl-bgm-empty-${tag}.png`) })
    await expect(page.getByTestId('bgm-panel')).toHaveScreenshot('detail-bgm-empty.png', { animations: 'disabled' })
  })

  test('采集 BGM 含曲目与「没有音频」「没用上」状态截图', async ({ page }, testInfo) => {
    const tag = sizeTagForProject(testInfo.project.name)
    const preview = loadBuryMePreview()
    await bootDetailHarness(page, preview, {
      bgmSummary: {
        tracks: [
          { order: 1, title: 'Cruel night', artist: 'MANYO', matchedAudioPath: '3.开本资料/BGM/Cruel night.mp3', usedInPhases: ['开场说明', '开场交流'], isUnused: false },
          { order: 2, title: 'Save Theme', artist: '内山修作', matchedAudioPath: '3.开本资料/BGM/Save Theme.mp3', usedInPhases: ['场景演绎'], isUnused: false },
          { order: 3, title: 'Spring Thaw', artist: 'Sleep Dealer', matchedAudioPath: '3.开本资料/BGM/Spring Thaw.mp3', usedInPhases: [], isUnused: true },
          { order: 4, title: '偲芳歌', artist: '群星', matchedAudioPath: null, usedInPhases: [], isUnused: true },
        ],
        unmatchedTrackTitles: ['偲芳歌'],
      },
    })
    await page.getByTestId('shelf-detail-source').click()
    await page.getByRole('tab', { name: 'BGM' }).click()
    await waitForLayoutSettle(page)
    await page.evaluate(async () => {
      await Promise.all(
        Array.from(document.querySelectorAll('.dt img')).map(img =>
          (img as HTMLImageElement).complete
            ? Promise.resolve()
            : new Promise(resolve => {
                img.addEventListener('load', resolve, { once: true })
                img.addEventListener('error', resolve, { once: true })
              }),
        ),
      )
    })
    await page.screenshot({ path: path.join(COMPARE_OUT_DIR, `impl-bgm-${tag}.png`) })
    await expect(page.getByTestId('bgm-panel')).toHaveScreenshot('detail-bgm.png', { animations: 'disabled' })
  })

  test('采集连接平板整屏扫码层：正常态', async ({ page }, testInfo) => {
    const tag = sizeTagForProject(testInfo.project.name)
    const preview = loadBuryMePreview()
    await bootDetailHarness(page, preview, { withTablet: true, withTakeoverPin: false, withFirewallBlocked: false })
    await page.getByRole('button', { name: '连接平板' }).click()
    await waitForLayoutSettle(page)
    await expect(page.getByTestId('pairing-room-code')).toBeVisible()
    await expect(page.getByTestId('pairing-cta')).toBeVisible()
    await expect(page.getByRole('button', { name: '关闭平板扫码' })).toBeVisible()
    await expect(page.getByTestId('pairing-slots').locator('.fy-pair-slot')).toHaveCount(6)
    const noScroll = await page.getByTestId('pairing-pane').evaluate(el => {
      const btn = el.querySelector('.fy-ov0-close')
      const br = btn?.getBoundingClientRect()
      const cr = el.querySelector('.cd1')?.getBoundingClientRect()
      const hr = el.querySelector('.ho')?.getBoundingClientRect()
      const swr = el.querySelector('.fy-ov0-switch')?.getBoundingClientRect()
      return {
        sx: el.scrollWidth <= el.clientWidth + 1,
        sy: el.scrollHeight <= el.clientHeight + 1,
        closeInRightHalf: Boolean(br && br.x > window.innerWidth * 0.75),
        cd1ToHoGap: cr && hr ? Math.round(hr.top - cr.bottom) : 0,
        hoToSwGap: hr && swr ? Math.round(swr.top - hr.bottom) : 0,
      }
    })
    expect(noScroll.sx).toBe(true)
    expect(noScroll.sy).toBe(true)
    expect(noScroll.closeInRightHalf).toBe(true)
    expect(noScroll.cd1ToHoGap).toBeGreaterThanOrEqual(30)
    expect(noScroll.hoToSwGap).toBeGreaterThanOrEqual(24)
    await page.evaluate(async () => {
      await Promise.all(
        Array.from(document.querySelectorAll('.ov0 img')).map(img =>
          (img as HTMLImageElement).complete
            ? Promise.resolve()
            : new Promise(resolve => {
                img.addEventListener('load', resolve, { once: true })
                img.addEventListener('error', resolve, { once: true })
              }),
        ),
      )
    })
    await page.screenshot({ path: path.join(COMPARE_OUT_DIR, `impl-pairing-${tag}.png`) })
    await expect(page.getByTestId('pairing-pane')).toHaveScreenshot('pairing-default.png', { animations: 'disabled' })
  })

  test('采集连接平板整屏扫码层：防火墙没放行', async ({ page }, testInfo) => {
    const tag = sizeTagForProject(testInfo.project.name)
    const preview = loadBuryMePreview()
    await bootDetailHarness(page, preview, { withTablet: true, withTakeoverPin: false, withFirewallBlocked: true })
    await page.getByRole('button', { name: '连接平板' }).click()
    await waitForLayoutSettle(page)
    const fwWrap = await page.getByTestId('pairing-firewall-warning').evaluate(el => {
      const span = el.querySelector('span')
      const dialog = el.closest('[role="dialog"]')
      if (!span || !dialog) return { lines: 0, clipped: true }
      const range = document.createRange()
      range.selectNodeContents(span)
      const sRect = span.getBoundingClientRect()
      const dRect = dialog.getBoundingClientRect()
      return { lines: range.getClientRects().length, clipped: sRect.left < dRect.left || sRect.right > dRect.right }
    })
    expect(fwWrap.lines).toBe(1)
    expect(fwWrap.clipped).toBe(false)
    await page.evaluate(async () => {
      await Promise.all(
        Array.from(document.querySelectorAll('.ov0 img')).map(img =>
          (img as HTMLImageElement).complete
            ? Promise.resolve()
            : new Promise(resolve => {
                img.addEventListener('load', resolve, { once: true })
                img.addEventListener('error', resolve, { once: true })
              }),
        ),
      )
    })
    await page.screenshot({ path: path.join(COMPARE_OUT_DIR, `impl-pairing-firewall-${tag}.png`) })
  })

  test('采集连接平板整屏扫码层：管理员接管码', async ({ page }, testInfo) => {
    const tag = sizeTagForProject(testInfo.project.name)
    const preview = loadBuryMePreview()
    await bootDetailHarness(page, preview, { withTablet: true, withTakeoverPin: true, withFirewallBlocked: true })
    await page.getByRole('button', { name: '连接平板' }).click()
    await waitForLayoutSettle(page)
    await expect(page.getByTestId('pairing-takeover-pin')).toBeVisible()
    await page.evaluate(async () => {
      await Promise.all(
        Array.from(document.querySelectorAll('.ov0 img')).map(img =>
          (img as HTMLImageElement).complete
            ? Promise.resolve()
            : new Promise(resolve => {
                img.addEventListener('load', resolve, { once: true })
                img.addEventListener('error', resolve, { once: true })
              }),
        ),
      )
    })
    await page.screenshot({ path: path.join(COMPARE_OUT_DIR, `impl-pairing-pin-${tag}.png`) })
    await expect(page.getByTestId('pairing-pane')).toHaveScreenshot('pairing-firewall-pin.png', { animations: 'disabled' })
  })
})
