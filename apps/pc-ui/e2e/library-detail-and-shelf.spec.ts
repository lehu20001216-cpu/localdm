import { test, expect, type Page } from '@playwright/test'
import { waitForLayoutSettle } from './helpers/geometry'

test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

const TINY_THUMB_DATA_URL =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="168" viewBox="0 0 120 168">'
      + '<rect width="120" height="168" rx="6" fill="#2b2621"/>'
      + '<rect x="10" y="10" width="100" height="148" rx="4" fill="none" stroke="#c89b5a" stroke-width="2"/>'
      + '<text x="60" y="90" text-anchor="middle" fill="#f0e6d2" font-size="14">原件</text>'
      + '</svg>'
  )

async function bootLibraryHarness(page: Page) {
  await page.route('**/*', async route => {
    const u = new URL(route.request().url())
    if (u.origin === 'https://paletale.local') {
      const target = 'http://127.0.0.1:4173' + u.pathname + u.search
      const res = await page.request.get(target)
      await route.fulfill({ status: res.status(), headers: res.headers(), body: await res.body() })
    } else if (u.origin === 'http://127.0.0.1:4173') {
      await route.continue()
    } else {
      await route.abort()
    }
  })

  await page.addInitScript((thumbUrl: string) => {
    const epoch = '55555555-5555-4555-8555-555555555555'
    let revision = 1

    const rows = Array.from({ length: 6 }, (_, i) => {
      const n = String(i + 1).padStart(2, '0')
      return {
        key: { packageId: `book-${n}`, packageVersion: '1.0', identity: `hash-${n}` },
        title: `测试剧目 ${n}`,
        playerCount: 6,
        canStart: true,
        lastPlayedAt: null,
        coverUrl: null,
        accentColor: null,
      }
    })

    const longSynopsis = Array.from(
      { length: 24 },
      (_, i) => `第 ${i + 1} 段公开简介：深秋雨夜的古堡钟声回荡，六位受邀前来的宾客在壁炉大厅聚集，每个人都在等待黎明前的真相浮出水面。`
    ).join('\n\n')

    const manyRoles = Array.from({ length: 18 }, (_, i) => ({
      roleId: `role-${i + 1}`,
      displayName: `角色 ${String(i + 1).padStart(2, '0')}`,
      status: 'confirmed' as const,
      description: `角色 ${i + 1} 的公开介绍文本。`,
      imageUrl: null,
      sources: [{ fileId: `role-file-${i + 1}`, fileName: `角色${i + 1}.pdf`, pageNumber: 1 }],
    }))

    const manyPhases = Array.from({ length: 36 }, (_, i) => ({
      title: `第 ${i + 1} 环 · 线索梳理与讨论`,
    }))

    const clueSources = Array.from({ length: 56 }, (_, i) => ({
      fileId: `pc-clue:one:clue-${i + 1}`,
      fileName: `线索卡 ${String(i + 1).padStart(2, '0')} · 现场证物`,
      pageNumber: 1,
    }))

    const state = {
      page: 'library' as 'library' | 'host' | 'settings' | 'wizard',
      session: {
        hasSession: false, sessionId: null, revision: 1, state: 'Prepared', label: '',
        title: '', phaseTitle: '', guidance: '', status: '', statusIsSuccess: true,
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
        status: '', models: [], voices: [], lastSelectedPackageId: null as string | null,
      },
      wizard: null,
      tablet: null,
    }

    const listeners = new Set<(e: MessageEvent) => void>()
    const emitSnapshot = () => {
      revision++
      const msg = new MessageEvent('message', {
        data: { kind: 'snapshot', version: 1, epoch, revision, data: structuredClone(state) },
      })
      listeners.forEach(fn => fn(msg))
    }

    Object.defineProperty(window, '__paletaleMode', { value: 'shell', writable: false })
    Object.defineProperty(window, '__paletaleContext', { value: Object.freeze({ epoch, revision }), writable: false })
    Object.defineProperty(window, 'chrome', {
      value: {
        webview: {
          addEventListener: (_t: string, fn: (e: MessageEvent) => void) => listeners.add(fn),
          removeEventListener: (_t: string, fn: (e: MessageEvent) => void) => listeners.delete(fn),
          postMessage: (req: { requestId: string; epoch: string; revision: number; command: string; payload: Record<string, unknown> }) => {
            const reply = (data: unknown, push = false) => {
              queueMicrotask(() => {
                const msg = new MessageEvent('message', {
                  data: { version: 1, requestId: req.requestId, epoch: req.epoch, revision: req.revision, ok: true, data },
                })
                listeners.forEach(fn => fn(msg))
                if (push) setTimeout(emitSnapshot, 0)
              })
            }
            if (req.command === 'state.get') return reply(structuredClone(state))
            if (req.command === 'library.list') return reply(rows)
            if (req.command === 'library.preview') {
              const key = req.payload as { packageId: string }
              const found = rows.find(r => r.key.packageId === key.packageId) ?? rows[0]
              return reply({
                key: found.key,
                title: found.title,
                playerCount: found.playerCount,
                canStart: found.canStart,
                materialCount: 56,
                synopsis: longSynopsis,
                roles: manyRoles.map(r => ({ name: r.displayName, description: r.description })),
                phases: manyPhases,
              })
            }
            if (req.command === 'library.intro-review') {
              const key = req.payload as { packageId: string }
              const found = rows.find(r => r.key.packageId === key.packageId) ?? rows[0]
              return reply({
                key: found.key,
                synopsisStatus: 'confirmed',
                synopsisText: longSynopsis,
                synopsisSources: [{ fileId: 'handbook-1', fileName: '组织者手册.pdf', pageNumber: 1 }],
                roles: manyRoles,
                clueSources,
              })
            }
            if (req.command === 'library.preview-source') {
              return reply({ dataUrl: thumbUrl })
            }
            if (req.command === 'library.select') {
              const key = req.payload as { packageId: string }
              state.setup.lastSelectedPackageId = key.packageId
              return reply({ accepted: true, command: req.command }, false)
            }
            if (req.command === 'nav.library') {
              state.page = 'library'
              return reply({ accepted: true, command: req.command }, true)
            }
            if (req.command === 'nav.host') {
              state.page = 'host'
              return reply({ accepted: true, command: req.command }, true)
            }
            if (req.command === 'nav.settings') {
              state.page = 'settings'
              return reply({ accepted: true, command: req.command }, true)
            }
            return reply({ accepted: true, command: req.command }, true)
          },
        },
      },
      writable: false,
    })
  }, TINY_THUMB_DATA_URL)

  await page.goto('https://paletale.local/index.html')
  await page.evaluate(() => document.fonts.ready)
  await expect(page.getByTestId('production-app')).toBeVisible()
  await expect(page.locator('.rack [role="option"]').first()).toBeVisible()
}

test('原件里 56 张线索卡能用滚轮滚到最后一张', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await bootLibraryHarness(page)
  await page.getByRole('button', { name: '看原件' }).click()
  await page.getByRole('tab', { name: '原件' }).click()
  await page.getByRole('tabpanel').getByRole('button', { name: '线索卡' }).first().click()
  const last = page.getByRole('tabpanel').getByRole('button').last()
  await expect(last).not.toBeInViewport()
  await page.mouse.move(720, 600)
  for (let step = 0; step < 30; step++) {
    await page.mouse.wheel(0, 600)
    await waitForLayoutSettle(page)
  }
  await expect(last).toBeInViewport({ ratio: 0.9 })
})

test('连点相邻的书不会误开原件，点「看原件」才开', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await bootLibraryHarness(page)
  for (const num of ['02', '03', '02', '01', '02']) {
    await page.getByRole('option', { name: new RegExp(`测试剧目 ${num}`) }).click()
    await expect(page.getByRole('tab')).toHaveCount(0)
    await waitForLayoutSettle(page)
  }
  await page.getByRole('button', { name: '看原件' }).click()
  await expect(page.getByRole('tab').first()).toBeVisible()
})

test('铺开或看原件时，点顶栏一下就走', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await bootLibraryHarness(page)
  const nav = page.getByRole('navigation', { name: '主导航' })
  const rack = page.getByRole('listbox', { name: '剧本架' })
  for (const enter of ['看原件', '全部']) {
    await page.getByRole('button', { name: enter }).click()
    await expect(rack).toBeHidden()
    await nav.getByRole('button', { name: '设置' }).click()
    await expect(page.getByTestId('v3-settings')).toBeVisible()
    await nav.getByRole('button', { name: '剧本' }).click()
    await expect(rack).toBeVisible()
    await page.getByRole('button', { name: enter }).click()
    await nav.getByRole('button', { name: '剧本' }).click()
    await expect(rack).toBeVisible()
  }
})
