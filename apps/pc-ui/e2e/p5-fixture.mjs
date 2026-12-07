import { PNG } from 'pngjs'

// 伪二维码位图（29x29），与 e2e/visual-evidence 的夹具一致
function makeQrFixture() {
  const image = new PNG({ width: 29, height: 29 })
  let seed = 7
  const random = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
  const draw = (x, y, width, height, color) => {
    for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) {
      if (column < 0 || row < 0 || column >= image.width || row >= image.height) continue
      image.data.set(color, (row * image.width + column) * 4)
    }
  }
  draw(0, 0, image.width, image.height, [251, 246, 238, 255])
  for (let y = 0; y < 29; y++) for (let x = 0; x < 29; x++) if (random() > .52) draw(x, y, 1, 1, [27, 10, 14, 255])
  for (const [x, y] of [[0, 0], [22, 0], [0, 22]]) {
    draw(x - 1, y - 1, 9, 9, [251, 246, 238, 255])
    draw(x, y, 7, 7, [27, 10, 14, 255])
    draw(x + 1, y + 1, 5, 5, [251, 246, 238, 255])
    draw(x + 2, y + 2, 3, 3, [27, 10, 14, 255])
  }
  return 'data:image/png;base64,' + PNG.sync.write(image).toString('base64')
}

const qrCodeDataUrl = makeQrFixture()

function makeSnapshot(id, lightTheme, stage) {
  const isMotion = stage === 'motion'
  const phaseTitles = ['阅读剧本', '开场', '第一轮搜证', '公开讨论', '第二轮搜证', '投票', '揭秘']
  const devices = [
    { id: 'd1', label: '林夕的 iPad', roleName: '一号位', admin: true, online: true },
    { id: 'd2', label: '陈默的 iPad', roleName: '二号位', admin: false, online: true },
    { id: 'd3', label: '阿木的 iPad', roleName: '三号位', admin: false, online: true },
    { id: 'd4', label: '朵拉的 iPad', roleName: '四号位', admin: false, online: true },
    { id: 'd5', label: '小周的 iPad', roleName: '六号位', admin: false, online: true },
  ]
  const roles = ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位'].map((label, index) => ({
    label,
    admin: index === 0,
    cards: [{ label: '专属卡', granted: index < 3 }],
  }))
  return {
    page: id === 'p5s1' ? 'host' : 'settings',
    session: {
      hasSession: true,
      sessionId: 'p5-session',
      revision: 1,
      state: 'Playing',
      label: '1:12',
      title: '示例剧目一',
      phaseTitle: '第一轮搜证',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: phaseTitles.map((title, index) => ({ number: index + 1, title, isCurrent: index === 2, isPast: index < 2, status: index < 2 ? '已完成' : '' })),
      conditions: [],
      pendingMaterials: [],
      releasedMaterials: [],
      revealedText: null,
      restartWarning: null,
      actions: [],
    },
    host: {
      isBusy: false,
      isGenerating: false,
      isSpeaking: false,
      canSend: true,
      dictationAvailable: true,
      isListening: false,
      dictationHint: '',
      dictationPartial: '',
      dictationLevel: 0,
      dictationProcessing: false,
      inputText: '',
      status: '就绪',
      contextUsage: '上下文 41%',
      pendingCorrection: null,
      messages: [],
      actions: [],
    },
    setup: {
      modelId: 'claude/opus-4.6',
      voiceId: 'zh-CN-XiaoxiaoNeural',
      autoRead: true,
      lightTheme,
      zoom: 1,
      contextTokens: 32768,
      chatWidth: 'Wide',
      dictationMode: 'Vad',
      dictationVadSilenceMs: 700,
      dictationDevice: '麦克风阵列 (Realtek)',
      busy: false,
      discovering: false,
      status: '已保存',
      dictationAvailable: true,
      microphones: ['麦克风阵列 (Realtek)', 'USB 电容麦克风'],
      micTesting: false,
      micLevel: 0,
      canExportLogs: true,
      ocrPythonPath: 'C:/tools/ocr/python.exe',
      mineruExecutable: 'C:/tools/mineru/mineru.exe',
      hostPrompt: '你是本局的组织者。开场时先请各位翻开角色本，读完再进入第一轮搜证。控场时保持中性，不替玩家推理；有人抢话时按发言队列指认下一位。',
      flowPrompt: '按七环推进：阅读剧本、开场、第一轮搜证、公开讨论、第二轮搜证、投票、揭秘。每环结束时确认平板已收到材料，再推进下一环。',
      models: [
        { id: 'claude/opus-4.6', provider: 'Claude CLI', label: 'Opus 4.6', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
        { id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
        { id: 'codex/gpt-5', provider: 'Codex', label: 'GPT-5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
      ],
      voices: [
        { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 温柔' },
        { id: 'zh-CN-YunxiNeural', label: '云希 · 干净' },
      ],
      lastSelectedPackageId: 'script-01',
    },
    wizard: null,
    tablet: {
      running: true,
      summary: '已加入 5 / 6',
      status: '已开 · 192.168.1.20:5180',
      error: null,
      localUrl: 'http://192.168.1.20:5180',
      addresses: ['http://192.168.1.20:5180', 'http://10.0.4.18:5180', 'http://198.18.0.1:5180'],
      selectedAddress: 'http://192.168.1.20:5180',
      joinedRoles: ['一号位', '二号位', '三号位', '四号位', '六号位'],
      roles,
      grantStatus: '',
      floorQueue: [],
      adminCount: 1,
      qrCodeDataUrl,
      devices: isMotion && id === 'p5s1' ? devices : devices,
    },
  }
}

async function openFixture(browser, id, { lightTheme = false, motion = false } = {}) {
  const viewport = { width: 1152, height: 720 }
  const videoDir = process.env.PARITY_VIDEO_DIR
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    reducedMotion: motion ? 'no-preference' : 'reduce',
    ...(videoDir ? { recordVideo: { dir: `${videoDir}/${id}`, size: viewport } } : {}),
  })
  const page = await context.newPage()
  if (process.env.PARITY_DEBUG === '1') {
    page.on('pageerror', error => globalThis.console.log('[pageerror]', error.message))
    page.on('console', message => { if (message.type() === 'error') globalThis.console.log('[console]', message.text().slice(0, 400)) })
  }
  const snapshot = makeSnapshot(id, lightTheme, motion ? 'motion' : 'static')
  await page.route('**/*', async route => {
    const url = new globalThis.URL(route.request().url())
    if (url.origin === 'https://paletale.local') {
      const target = `http://127.0.0.1:${process.env.PARITY_PORT ?? '5184'}${url.pathname}${url.search}`
      const response = await page.request.get(target)
      await route.fulfill({ status: response.status(), headers: response.headers(), body: await response.body() })
    } else if (url.origin === `http://127.0.0.1:${process.env.PARITY_PORT ?? '5184'}`) {
      await route.continue()
    } else {
      await route.abort()
    }
  })
  await page.addInitScript(initial => {
    const epoch = '44444444-4444-4444-8444-444444444444'
    let revision = 1
    const listeners = new Set()
    const state = globalThis.structuredClone(initial)
    const emit = () => {
      revision++
      const message = new globalThis.MessageEvent('message', { data: { kind: 'snapshot', version: 1, epoch, revision, data: globalThis.structuredClone(state) } })
      listeners.forEach(listener => listener(message))
    }
    const reply = (request, data, pushSnapshot = false) => {
      globalThis.queueMicrotask(() => {
        const message = new globalThis.MessageEvent('message', { data: { version: 1, requestId: request.requestId, epoch: request.epoch, revision: request.revision, ok: true, data } })
        listeners.forEach(listener => listener(message))
        if (pushSnapshot) globalThis.setTimeout(emit, 0)
      })
    }
    const webview = {
      addEventListener(_type, listener) { listeners.add(listener) },
      removeEventListener(_type, listener) { listeners.delete(listener) },
      postMessage(request) {
        if (request.command === 'state.get') { reply(request, globalThis.structuredClone(state)); return }
        if (request.command === 'settings.model') state.setup.modelId = request.payload.modelId
        else if (request.command === 'settings.voice') state.setup.voiceId = request.payload.voiceId
        else if (request.command === 'settings.theme') state.setup.lightTheme = request.payload.lightTheme
        else if (request.command === 'settings.auto-read') state.setup.autoRead = request.payload.enabled
        else if (request.command === 'settings.context-tokens') state.setup.contextTokens = request.payload.tokens
        else if (request.command === 'settings.chat-width') state.setup.chatWidth = request.payload.width
        else if (request.command === 'settings.dictation') {
          if (request.payload.mode) state.setup.dictationMode = request.payload.mode
          if (request.payload.device) state.setup.dictationDevice = request.payload.device
          if (typeof request.payload.vadSilenceMs === 'number') state.setup.dictationVadSilenceMs = request.payload.vadSilenceMs
        } else if (request.command === 'settings.toggle-mic-test') {
          state.setup.micTesting = !state.setup.micTesting
          state.setup.micLevel = state.setup.micTesting ? 62 : 0
        } else if (request.command === 'settings.export-logs') {
          state.setup.status = '日志已导出'
        } else if (request.command === 'tablet.edit') {
          const { operation, row, column, desired } = request.payload
          if (operation === 'address' && state.tablet.addresses[row]) state.tablet.selectedAddress = state.tablet.addresses[row]
          if (operation === 'grant') {
            const role = state.tablet.roles[row]
            if (role?.cards[column]) role.cards[column].granted = desired
          }
          if (operation === 'device-admin') {
            state.tablet.devices = state.tablet.devices.map((device, index) => ({ ...device, admin: index === row ? desired : device.admin }))
            state.tablet.roles = state.tablet.roles.map((role, index) => ({ ...role, admin: index === row ? desired : role.admin }))
            state.tablet.adminCount = state.tablet.devices.filter(device => device.admin).length
          }
        }
        reply(request, { accepted: true, command: request.command }, true)
      },
    }
    globalThis.Object.defineProperty(globalThis, '__paletaleMode', { value: 'shell', writable: false })
    globalThis.Object.defineProperty(globalThis, '__paletaleContext', { value: globalThis.Object.freeze({ epoch, revision }), writable: false })
    globalThis.Object.defineProperty(globalThis, 'chrome', { value: { webview }, writable: false })
  }, snapshot)
  await page.goto('https://paletale.local/index.html')
  await page.locator('[data-testid="production-app"]').waitFor()
  await page.evaluate(() => globalThis.document.fonts.ready)
  await page.waitForFunction(theme => globalThis.document.documentElement.dataset.theme === theme, lightTheme ? 'light' : 'dark')
  if (id === 'p5s1') {
    await page.getByRole('button', { name: /平板扫码/ }).first().click()
    await page.getByRole('dialog', { name: '平板扫码连接' }).waitFor()
    await page.getByRole('button', { name: '选择本机地址' }).click()
    await page.locator('#p5s1').waitFor()
  } else {
    const nav = { p5s2: '主持人', p5s3: '外观', p5s4: '平板', p5s5: '诊断', p5s6: '提示词' }[id]
    if (nav) await page.getByRole('button', { name: nav, exact: true }).click()
    await page.locator(`#${id}`).waitFor()
  }
  return { context, page }
}

export { makeSnapshot, openFixture }
