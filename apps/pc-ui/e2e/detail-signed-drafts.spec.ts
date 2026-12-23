import { test, expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { waitForLayoutSettle } from './helpers/geometry'

const BURYME_PKG_PATH = 'C:/Users/ASUS/AppData/Local/LocalDm/packages/pkg-37327a10beae-1.json'
const BURYME_ASSETS_ROOT = 'C:/Users/ASUS/AppData/Local/LocalDm/assets/b2e11e139138101fabedb7cc9ca6af5fe3de3ad14d4df8084afb6e9bfe5a27e7'
const BURYME_COVER_PATH = `${BURYME_ASSETS_ROOT}/cover-candidates/47f043802602427aad4e797110c45077c82c0f0b65976dce5dc5dbc29610699e.jpg`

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
    const revision = 1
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
  await expect(page.getByRole('button', { name: '看原件' })).toBeVisible({ timeout: 10000 })
}

// 真书的简介、151 条清单、勘误和曲目都比样张长，只有本机有这本书，别处跳过。
test.skip(!fs.existsSync(BURYME_PKG_PATH), '这台电脑没有这本真书')

test('真书的原件各分区不横向溢出，简介不截断，勘误打得开', async ({ page }) => {
  await bootDetailHarness(page, loadBuryMePreview(), {
    withTablet: true,
    bgmSummary: {
      tracks: [
        { order: 1, title: 'Cruel night', artist: 'MANYO', matchedAudioPath: 'BGM/Cruel night.mp3', usedInPhases: ['开场说明', '开场交流'], isUnused: false },
        { order: 2, title: '偲芳歌', artist: '群星', matchedAudioPath: null, usedInPhases: [], isUnused: true },
      ],
      unmatchedTrackTitles: ['偲芳歌'],
    },
  })
  await page.getByRole('button', { name: '看原件' }).click()
  const tabs = page.getByRole('tab')
  const panel = page.getByRole('tabpanel')
  await expect(tabs.first()).toBeVisible()
  for (let k = 0; k < await tabs.count(); k++) {
    await tabs.nth(k).click()
    await waitForLayoutSettle(page)
    const name = await tabs.nth(k).textContent() ?? ''
    expect((await panel.textContent())?.length, `${name} 有内容`).toBeGreaterThan(4)
    expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth), `${name} 横向溢出`).toBeLessThanOrEqual(1)
  }
  await tabs.first().click()
  await page.getByRole('button', { name: /勘误/ }).first().click()
  await expect(page.getByRole('dialog')).toBeVisible()
})
