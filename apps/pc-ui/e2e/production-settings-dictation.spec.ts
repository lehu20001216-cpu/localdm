import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'

test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

async function bootSettingsHost(page: Page) {
  await page.route('**/*', async route => {
    const u = new URL(route.request().url())
    if (u.origin === 'https://paletale.local') {
      try {
        const res = await page.request.get('http://127.0.0.1:4173' + u.pathname + u.search)
        await route.fulfill({ status: res.status(), headers: res.headers(), body: await res.body() })
      } catch {
        await route.abort().catch(() => {})
      }
    } else if (u.origin === 'http://127.0.0.1:4173') {
      await route.continue()
    } else {
      await route.abort()
    }
  })

  await page.addInitScript(() => {
    const epoch = '33333333-3333-4333-8333-333333333333'
    let revision = 1
    let lastSaved: Record<string, unknown> | null = null
    const state = {
      page: 'settings',
      session: {
        hasSession: false, sessionId: null, revision: 1, state: 'None', label: '',
        title: '合成测试剧目', phaseTitle: '', guidance: '', status: '', statusIsSuccess: true,
        phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [],
        revealedText: null, restartWarning: null, actions: [],
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: false, canSend: false,
        dictationAvailable: true, isListening: false, dictationHint: '', inputText: '',
        status: '就绪', contextUsage: '', pendingCorrection: null, messages: [], actions: [],
        dictationPartial: '', dictationLevel: 0, dictationProcessing: false,
      },
      setup: {
        modelId: 'claude/sonnet-5.5',
        voiceId: 'zh-CN-XiaoxiaoNeural',
        autoRead: false,
        lightTheme: false,
        zoom: 1,
        contextTokens: 32768,
        busy: false,
        discovering: false,
        status: '已就绪',
        models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['medium'] }],
        voices: [{ id: 'zh-CN-XiaoxiaoNeural', label: '晓晓' }],
        chatWidth: 'Wide',
        mineruExecutable: '',
        ocrPythonPath: '',
        hostPrompt: '',
        flowPrompt: '',
        canExportLogs: false,
        dictationAvailable: true,
        dictationMode: 'Vad',
        dictationVadSilenceMs: 700,
        dictationDevice: '系统默认',
        microphones: ['系统默认', 'USB 桌面麦'],
        micTesting: false,
        micLevel: 0,
      },
      wizard: null,
      tablet: null,
    }
    const listeners = new Set<(e: MessageEvent) => void>()
    const post = (data: unknown) => {
      const event = new MessageEvent('message', { data })
      listeners.forEach(l => l(event))
    }
    const pushSnapshot = () => {
      revision++
      post({ kind: 'snapshot', version: 1, epoch, revision, data: structuredClone(state) })
    }
    Object.defineProperty(window, '__settingsBridge', {
      value: { lastSaved: () => lastSaved },
    })
    Object.defineProperty(window, '__paletaleMode', { value: 'shell', writable: false })
    Object.defineProperty(window, '__paletaleContext', { value: Object.freeze({ epoch, revision }), writable: false })
    Object.defineProperty(window, 'chrome', {
      value: {
        webview: {
          addEventListener: (_t: string, cb: (e: MessageEvent) => void) => listeners.add(cb),
          removeEventListener: (_t: string, cb: (e: MessageEvent) => void) => listeners.delete(cb),
          postMessage: (raw: unknown) => {
            const msg = raw as { requestId: string; epoch: string; revision: number; command: string; payload: Record<string, unknown> }
            if (msg.command === 'state.get') {
              queueMicrotask(() => {
                post({ version: 1, epoch: msg.epoch, revision: msg.revision, requestId: msg.requestId, ok: true, data: structuredClone(state) })
              })
              return
            }
            if (msg.command === 'settings.refresh-microphones') {
              state.setup.microphones = ['系统默认', 'USB 桌面麦', '阵列麦克风']
              state.setup.status = '检测到 2 个可用麦克风。'
            } else if (msg.command === 'settings.toggle-mic-test') {
              state.setup.micTesting = !state.setup.micTesting
              state.setup.micLevel = state.setup.micTesting ? 72 : 0
            } else if (msg.command === 'settings.save') {
              lastSaved = msg.payload
              state.setup.dictationMode = String(msg.payload.dictationMode)
              state.setup.dictationVadSilenceMs = Number(msg.payload.dictationVadSilenceMs)
              state.setup.dictationDevice = String(msg.payload.dictationDevice)
              state.setup.micTesting = false
              state.setup.micLevel = 0
              state.setup.status = '设置已保存。'
            }
            queueMicrotask(() => {
              post({ version: 1, epoch: msg.epoch, revision: msg.revision, requestId: msg.requestId, ok: true, data: { accepted: true, command: msg.command } })
              setTimeout(pushSnapshot, 0)
            })
          },
        },
      },
    })
  })

  await page.goto('https://paletale.local/index.html', { waitUntil: 'domcontentloaded' })
}

test('设置页可配置听写方式、停顿阈值、刷新与测试麦克风并随保存落盘', async ({ page }) => {
  await bootSettingsHost(page)

  const dictationTab = page.getByTestId('settings-nav-dictation')
  await dictationTab.click()
  await expect(dictationTab).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '刷新', exact: true }).click()

  await page.getByRole('button', { name: '测试麦克风' }).click()
  await expect(page.getByRole('button', { name: '停止测试' })).toBeVisible()
  await expect(page.getByRole('progressbar', { name: '麦克风电平' })).toHaveAttribute('aria-valuenow', '72')

  await expect(page.getByRole('button', { name: '保存设置' })).toHaveCount(0)

  const vadInput = page.getByRole('slider', { name: '停顿分段阈值（毫秒）' })
  await expect(vadInput).toBeEnabled()
  await vadInput.focus()
  await vadInput.press('End')
  await vadInput.blur()
  await page.getByTestId('dictation-seg-hold').click()
  await expect(vadInput).toBeDisabled()
  await page.locator('#actual-mic').click()
  await page.getByRole('option', { name: '阵列麦克风' }).click()

  await expect(page.getByRole('status')).toHaveText('设置已保存。')
  await expect(page.getByRole('button', { name: '测试麦克风' })).toBeVisible()

  const saved = await page.evaluate(() =>
    (window as unknown as { __settingsBridge: { lastSaved: () => Record<string, unknown> | null } }).__settingsBridge.lastSaved()
  )
  expect(saved).toMatchObject({
    dictationMode: 'PushToTalk',
    dictationVadSilenceMs: 3000,
    dictationDevice: '阵列麦克风',
  })
})
