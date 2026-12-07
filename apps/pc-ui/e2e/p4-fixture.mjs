
function makeSnapshot(id, lightTheme, stage) {
  const isMotion = stage === 'motion'
  const phaseTitles = ['阅读剧本', '开场', '第一轮搜证', '公开讨论', '第二轮搜证', '投票', '揭秘']
  const audioAction = stage === 'motion' && id === 'p4s7'
    ? [{ command: 'session.dispatch-private-audio', label: '分发私密音频', enabled: true }]
    : []
  const releaseAction = id === 'p4s5'
    ? [{ command: 'session.release', label: '发地点甲的卡', enabled: true }]
    : []
  const submissionProgress = [
    { submissionId: 'secret-choice', title: '秘密抉择', submittedCount: isMotion ? 0 : 2, requiredCount: 2, allCollected: !isMotion, revealed: !isMotion, unlockMaterialIds: ['地点甲'] },
    { submissionId: 'secret-code', title: '暗号', submittedCount: isMotion ? 0 : 6, requiredCount: 6, allCollected: !isMotion, revealed: !isMotion, unlockMaterialIds: [] },
  ]
  const hostMessages = id === 'p4s2'
    ? [
        { id: 'm1', author: '主持', text: '好，阅读时间到。请大家把角色本翻到最后一页。', speechState: 'Done', speechNote: '朗读完', canReplay: true },
        { id: 'voice-host', author: '主持', text: '第一轮搜证开始，可搜地点有五处，每人可以搜两处。', speechState: 'Ready', speechNote: '尚未朗读', canReplay: true, audio: { kind: 'replay', label: '主持语音', url: '', durationSeconds: 13 } },
        { id: 'voice-expired', author: '玩家', text: '我先搜地点甲和地点乙，可以吗？', speechState: 'Idle', speechNote: '', canReplay: false, audio: { kind: 'recording', label: '玩家原声', url: '/missing-audio.wav', durationSeconds: 13 } },
        { id: 'm4', author: '主持', text: '可以。地点甲和地点乙已记在你的名下，线索卡马上出现在你的平板上。', speechState: 'Done', speechNote: '朗读完', canReplay: true },
      ]
    : [{ id: 'm1', author: '主持', text: id === 'p4s1' && !isMotion ? '请把地点甲的线索卡发给三号位。' : '可以。地点甲和地点乙已记在你的名下，线索卡马上出现在你的平板上。', speechState: 'Done', speechNote: '朗读完', canReplay: true }]

  const privateAudio = isMotion
    ? '只给一号位的录音：已听完 0/1；只给二号位的录音：已听完 0/1；只给四号位的录音：已听完 0/1'
    : '只给一号位的录音：已听完 1/1；只给二号位的录音：已听完 0/1；只给四号位的录音：已听完 1/1'
  const tablet = {
    running: true,
    summary: '已加入 5 / 6',
    status: '已开启',
    error: null,
    localUrl: 'http://127.0.0.1:5188/',
    joinedRoles: ['一号位', '二号位', '三号位', '四号位', '六号位'],
    addresses: ['http://127.0.0.1:5188/'],
    selectedAddress: 'http://127.0.0.1:5188/',
    roles: [
      { label: '一号位', admin: true, cards: [{ label: '专属卡', granted: true }] },
      { label: '二号位', admin: false, cards: [{ label: '专属卡', granted: true }] },
      { label: '三号位', admin: false, cards: [{ label: '专属卡', granted: true }] },
      { label: '四号位', admin: false, cards: [{ label: '专属卡', granted: false }] },
      { label: '六号位', admin: false, cards: [{ label: '专属卡', granted: false }] },
    ],
    grantStatus: '',
    floorQueue: id === 'p4s4' || id === 'p4s5' ? ['三号位', '一号位', '二号位', '四号位'] : [],
    adminCount: 1,
    qrCodeDataUrl: null,
    devices: [
      { id: 'd1', label: '林夕的 iPad', roleName: '一号位', admin: true, online: true },
      { id: 'd2', label: '陈默的 iPad', roleName: '二号位', admin: false, online: true },
      { id: 'd3', label: '阿木的 iPad', roleName: '三号位', admin: false, online: true },
      { id: 'd4', label: '朵拉的 iPad', roleName: '四号位', admin: false, online: true },
      { id: 'd5', label: '小周的 iPad', roleName: '六号位', admin: false, online: true },
    ],
  }

  return {
    page: 'host',
    session: {
      hasSession: true,
      sessionId: 'p4-session',
      revision: 1,
      state: id === 'p4s3' ? 'Paused' : 'Playing',
      label: '1:12',
      title: '示例剧目一',
      phaseTitle: '第一轮搜证',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases: phaseTitles.map((title, index) => ({ number: index + 1, title, isCurrent: index === 2, isPast: index < 2, status: index < 2 ? '已完成' : '' })),
      conditions: [],
      pendingMaterials: ['地点甲 · 3 张'],
      releasedMaterials: ['地点乙 · 2 张'],
      revealedText: null,
      restartWarning: null,
      actions: [
        { command: 'session.advance', label: '进入公开讨论', enabled: true },
        { command: 'session.pause-resume', label: id === 'p4s3' ? '恢复本局' : '暂停', enabled: true },
        ...releaseAction,
        ...audioAction,
      ],
      ...(id === 'p4s6' ? { submissionProgress } : {}),
      ...(id === 'p4s7' ? { privateAudio } : {}),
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
      messages: hostMessages,
      actions: [],
    },
    setup: {
      modelId: 'claude/sonnet-5.5',
      voiceId: 'zh-CN-XiaoxiaoNeural',
      autoRead: true,
      lightTheme,
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '已保存',
      models: [{ id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] }],
      voices: [{ id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 温柔' }],
    },
    wizard: null,
    tablet,
  }
}

async function openFixture(browser, id, { lightTheme = false, motion = false } = {}) {
  const viewport = id === 'p4s5' ? { width: 1050, height: 790 } : { width: 1152, height: 720 }
  const videoDir = process.env.PARITY_VIDEO_DIR
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: id === 'p4s5' ? 1152 / 1050 : 1,
    reducedMotion: motion ? 'no-preference' : 'reduce',
    ...(videoDir ? { recordVideo: { dir: `${videoDir}/${id}`, size: viewport } } : {}),
  })
  const page = await context.newPage()
  if (process.env.PARITY_DEBUG === '1') {
    page.on('pageerror', error => globalThis.console.log('[pageerror]', error.message))
    page.on('console', message => { if (message.type() === 'error') globalThis.console.log('[console]', message.text().slice(0, 500)) })
  }
  const snapshot = makeSnapshot(id, lightTheme, motion ? 'motion' : 'static')
  await page.route('**/*', async route => {
    const url = new globalThis.URL(route.request().url())
    if (url.origin === 'https://paletale.local') {
      const target = `http://127.0.0.1:${process.env.PARITY_PORT ?? '5183'}${url.pathname}${url.search}`
      const response = await page.request.get(target)
      await route.fulfill({ status: response.status(), headers: response.headers(), body: await response.body() })
    } else if (url.origin === `http://127.0.0.1:${process.env.PARITY_PORT ?? '5183'}`) {
      await route.continue()
    } else {
      await route.abort()
    }
  })
  await page.addInitScript(initial => {
    const epoch = '33333333-3333-4333-8333-333333333333'
    let revision = 1
    const listeners = new Set()
    const commands = []
    const browserWindow = globalThis
    const state = browserWindow.structuredClone(initial)
    const emit = () => {
      revision++
      const message = new browserWindow.MessageEvent('message', { data: { kind: 'snapshot', version: 1, epoch, revision, data: browserWindow.structuredClone(state) } })
      listeners.forEach(listener => listener(message))
    }
    const reply = (request, data, pushSnapshot = false) => {
      browserWindow.queueMicrotask(() => {
        const message = new browserWindow.MessageEvent('message', { data: { version: 1, requestId: request.requestId, epoch: request.epoch, revision: request.revision, ok: true, data } })
        listeners.forEach(listener => listener(message))
        if (pushSnapshot) browserWindow.setTimeout(emit, 0)
      })
    }
    const webview = {
      addEventListener(_type, listener) { listeners.add(listener) },
      removeEventListener(_type, listener) { listeners.delete(listener) },
      postMessage(request) {
        if (request.command === 'state.get') { reply(request, browserWindow.structuredClone(state)); return }
        commands.push({ command: request.command, payload: request.payload })
        if (request.command === 'voice.toggle') {
          state.host.isListening = !state.host.isListening
          state.host.dictationPartial = state.host.isListening ? '嗯那个，把线索先发给三号位吧' : ''
          state.host.dictationLevel = state.host.isListening ? .62 : 0
        } else if (request.command === 'voice.cancel') {
          state.host.isListening = false
          state.host.dictationProcessing = false
          state.host.dictationPartial = ''
        } else if (request.command === 'host.send') {
          state.host.messages.push({ id: `m${state.host.messages.length + 1}`, author: '主持', text: request.payload.text, speechState: 'Done', speechNote: '朗读完', canReplay: true })
          state.host.inputText = ''
        } else if (request.command === 'host.replay') {
          state.host.isSpeaking = true
          state.host.messages = state.host.messages.map(message => message.id === request.payload.text ? { ...message, speechState: 'Speaking' } : message)
        } else if (request.command === 'session.pause-resume') {
          state.session.state = state.session.state === 'Paused' ? 'Playing' : 'Paused'
        } else if (request.command === 'session.reveal-submission') {
          state.session.submissionProgress = state.session.submissionProgress.map(item => item.submissionId === request.payload.submissionId ? { ...item, revealed: true } : item)
        } else if (request.command === 'session.dispatch-private-audio') {
          state.session.actions = state.session.actions.filter(action => action.command !== 'session.dispatch-private-audio')
        } else if (request.command === 'tablet.edit' && request.payload.operation === 'grant') {
          const role = state.tablet.roles[request.payload.row]
          const card = role?.cards[request.payload.column]
          if (card) card.granted = request.payload.desired
        }
        reply(request, { accepted: true, command: request.command }, true)
      },
    }
    Object.defineProperty(browserWindow, '__paletaleMode', { value: 'shell', writable: false })
    Object.defineProperty(browserWindow, '__paletaleContext', { value: Object.freeze({ epoch, revision }), writable: false })
    Object.defineProperty(browserWindow, 'chrome', { value: { webview }, writable: false })
    Object.defineProperty(browserWindow, '__parityHarness', {
      value: {
        setSnapshot(patch) {
          for (const [key, value] of Object.entries(patch)) {
            if (value && typeof value === 'object' && !Array.isArray(value) && state[key] && typeof state[key] === 'object') Object.assign(state[key], value)
            else state[key] = value
          }
          emit()
        },
        getCommands() { return commands.slice() },
      },
      writable: false,
    })
  }, snapshot)
  await page.goto('https://paletale.local/index.html')
  await page.locator('[data-testid="production-app"]').waitFor()
  await page.evaluate(() => globalThis.document.fonts.ready)
  await page.waitForFunction(theme => globalThis.document.documentElement.dataset.theme === theme, lightTheme ? 'light' : 'dark')
  if (id === 'p4s2') {
    await page.getByRole('button', { name: '记录' }).click()
    await page.locator('.fy-log').waitFor()
    await page.locator('.fy-audio-pill.is-unavailable').first().waitFor({ timeout: 2500 }).catch(() => {})
  }
  return { context, page }
}


export { makeSnapshot, openFixture }
