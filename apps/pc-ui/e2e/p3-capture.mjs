import { chromium } from 'playwright'
import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const source = 'D:/2/dev/dm/docs/ui-redesign'
const output = path.join(root, 'parity-out')
const width = 1152
const height = 720
const allScenes = ['p3s1', 'p3s2', 'p3s3', 'p3s4', 'p3s5', 'p3s6']
const scenes = process.env.P3_SCENES ? process.env.P3_SCENES.split(',').filter(Boolean) : allScenes
const frameTimes = Array.from({ length: 21 }, (_, index) => index * 400)

function phasesFor(scene) {
  const names = ['阅读剧本', '开场', '第一轮搜证', '公开讨论', '第二轮搜证', '投票', '揭秘']
  if (scene !== 'p3s3') {
    const active = scene === 'p3s1' || scene === 'p3s2' ? 0 : scene === 'p3s4' ? 2 : 2
    return names.map((title, index) => ({ number: index + 1, title, isCurrent: index === active, isPast: index < active, status: index < active ? '已完成' : '未开始' }))
  }
  const acts = ['第一幕', '上篇', '下篇', '第三幕', '终幕']
  const chapterNames = [
    ['开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息'],
    ['开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息'],
    ['开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息'],
    ['开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息'],
    ['终幕开场', '终幕阅本', '投票指认', '真相复盘'],
  ]
  let number = 0
  return acts.flatMap((act, actIndex) => chapterNames[actIndex].map((name, index) => {
    number++
    return {
      number,
      title: index === 0 ? `${act} · ${name}` : name,
      isCurrent: number === 11,
      isPast: number < 11,
      status: number < 11 ? '已完成' : '未开始',
    }
  }))
}

function messagesFor(scene) {
  if (scene === 'p3s2') {
    return [
      { id: 'm1', author: 'DM', text: '请各位阅读各自角色本，记下关键时间与线索。', speechState: 'Done', speechNote: '', canReplay: true },
      { id: 'm2', author: '一号位', text: '我差不多读到末尾了，还有两页。', speechState: 'Done', speechNote: '', canReplay: false },
      { id: 'm3', author: 'DM', text: '不急，先理清时间线，大家合上剧本后再开启搜证。', speechState: 'Done', speechNote: '', canReplay: true },
    ]
  }
  if (scene === 'p3s3') {
    return [
      { id: 'm1', author: 'DM', text: '可以。地点甲和地点乙已记在你名下，线索卡马上出现在你的平板上。', speechState: 'Done', speechNote: '', canReplay: true },
    ]
  }
  if (scene === 'p3s4') {
    return [
      { id: 'm0', author: 'DM', text: '阅读时间到，请把角色本翻到末页。', speechState: 'Done', speechNote: '', canReplay: true },
      { id: 'div-s1', author: '', text: '进入 · 第一轮搜证', speechState: 'Done', speechNote: '', canReplay: false },
      { id: 'm1', author: 'DM', text: '第一轮搜证开始，可搜地点有五处，每人可以搜两处。', speechState: 'Done', speechNote: '', canReplay: true },
      { id: 'm2', author: '二号位', text: '我先搜地点甲和地点乙，可以吗？', speechState: 'Done', speechNote: '', canReplay: false },
      { id: 'm3', author: 'DM', text: '可以。线索卡已发送到各位平板，接下来可以开始公开讨论。', speechState: 'Done', speechNote: '', canReplay: true },
    ]
  }
  if (scene === 'p3s6') {
    return [
      { id: 'm1', author: 'DM', text: '第一轮搜证开始，可搜地点有五处，每人可以搜两处。', speechState: 'Done', speechNote: '', canReplay: true },
      { id: 'm2', author: '二号位', text: '我先搜地点甲和地点乙，可以吗？', speechState: 'Done', speechNote: '', canReplay: false },
      { id: 'm3', author: 'DM', text: '可以。地点甲和地点乙已记在你名下，线索卡马上出现在你的平板上。下一位想去哪里？', speechState: 'Done', speechNote: '', canReplay: true },
    ]
  }
  return [
    { id: 'm1', author: 'DM', text: '第一轮搜证开始，可搜地点有五处，每人可以搜两处。', speechState: 'Done', speechNote: '', canReplay: true },
    { id: 'm2', author: '二号位', text: '我先搜地点甲和地点乙，可以吗？', speechState: 'Done', speechNote: '', canReplay: false },
    { id: 'm3', author: 'DM', text: '可以。地点甲和地点乙已记在你名下，线索卡马上出现在你的平板上。', speechState: 'Done', speechNote: '', canReplay: true },
  ]
}

function advanceLabelFor(scene) {
  if (scene === 'p3s1') return '进入 · 开场'
  if (scene === 'p3s2') return '进入第一轮搜证'
  if (scene === 'p3s3') return '进入 · 幕间休息'
  return '进入 · 公开讨论'
}

function snapshotFor(scene, theme, emptyStart = false) {
  const phases = emptyStart ? [] : phasesFor(scene)
  const isReady = scene === 'p3s1' && !emptyStart
  const title = '示例剧目一'
  const correction = scene === 'p3s4' ? '请把「第一轮搜证」调整为「公开讨论」。' : null
  const pendingMaterials = scene === 'p3s1' || scene === 'p3s2' ? [] : ['地点甲 · 3 张']
  const releasedMaterials = scene === 'p3s1' ? [] : scene === 'p3s2' ? ['开场角色本'] : ['地点乙 · 2 张']
  return {
    page: 'host',
    session: {
      hasSession: !emptyStart,
      sessionId: emptyStart ? null : 'session-p3',
      revision: 1,
      state: isReady ? 'Playing' : scene === 'p3s1' ? 'Prepared' : 'Playing',
      label: scene === 'p3s1' ? (emptyStart ? '' : '0:00') : '1:12',
      title: emptyStart ? '' : title,
      phaseTitle: scene === 'p3s1' || scene === 'p3s2' ? '阅读剧本' : scene === 'p3s3' ? '第一幕 · 集中推理' : '第一轮搜证',
      guidance: '',
      status: '',
      statusIsSuccess: true,
      phases,
      conditions: [],
      pendingMaterials,
      releasedMaterials,
      revealedText: null,
      restartWarning: null,
      actions: [
        ...(scene === 'p3s1' && !isReady ? [{ command: 'session.start', label: '开始本局', enabled: true }] : []),
        { command: 'session.advance', label: advanceLabelFor(scene), enabled: true },
        { command: 'session.pause-resume', label: '暂停', enabled: true },
      ],
    },
    host: {
      isBusy: false,
      isGenerating: false,
      isSpeaking: false,
      canSend: true,
      dictationAvailable: true,
      isListening: false,
      dictationHint: '',
      inputText: '',
      status: '就绪',
      contextUsage: scene === 'p3s6' ? '上下文 84%' : '上下文 41%',
      pendingCorrection: correction,
      messages: messagesFor(scene),
      actions: [
        ...(correction ? [
          { command: 'host.dismiss-correction', label: '不用', enabled: true },
          { command: 'host.confirm-correction', label: '同意', enabled: true },
        ] : []),
      ],
      countdownStatus: scene === 'p3s2' ? '倒计时结束。' : '',
      currentBgmName: scene === 'p3s6' ? '示例环境音' : null,
      bgmMuted: false,
      scriptedPerformanceActive: true,
      canReplayScript: true,
      canSkipScript: true,
      canToggleBgmMute: scene === 'p3s6',
    },
    setup: {
      modelId: 'claude/sonnet-5.5',
      voiceId: 'voice-1',
      autoRead: false,
      lightTheme: theme === 'day',
      zoom: 1,
      contextTokens: 32768,
      busy: false,
      discovering: false,
      status: '',
      models: [
        { id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
        { id: 'claude/opus-4.6', provider: 'Claude CLI', label: 'Opus 4.6', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
        { id: 'openai/gpt-5.4', provider: 'Codex CLI', label: 'GPT-5.4', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
        { id: 'google/gemini-3-pro', provider: 'Gemini CLI', label: 'Gemini 3 Pro', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
      ],
      voices: [],
    },
    wizard: null,
    tablet: emptyStart ? null : {
      running: true,
      summary: '已加入 5 / 6',
      status: '已开启',
      error: null,
      localUrl: 'http://127.0.0.1:5180',
      joinedRoles: ['一号位', '二号位', '三号位', '四号位', '六号位'],
      addresses: [],
      selectedAddress: null,
      roles: scene === 'p3s1'
        ? ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位'].map(label => ({ label, admin: false, cards: [] }))
        : [],
      grantStatus: '',
    },
  }
}

async function openPage(browser, scene, theme, emptyStart = false, motionStart = false) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'no-preference' })
  page.on('pageerror', error => process.stderr.write(`页面错误 ${scene}/${theme}: ${error.message}\n`))
  page.on('console', message => { if (message.type() === 'error') process.stderr.write(`控制台错误 ${scene}/${theme}: ${message.text()}\n`) })
  const state = snapshotFor(scene, theme, emptyStart)
  if (motionStart && scene === 'p3s2') state.host.countdownStatus = '倒计时 02:35'
  await page.addInitScript(initialState => {
    const epoch = '22222222-2222-4222-8222-222222222222'
    let revision = 1
    const state = structuredClone(initialState)
    const listeners = new Set()
    const commands = []
    const emitSnapshot = () => {
      revision++
      const event = new MessageEvent('message', { data: { kind: 'snapshot', version: 1, epoch, revision, data: structuredClone(state) } })
      listeners.forEach(listener => listener(event))
    }
    const reply = (request, data, update = false) => queueMicrotask(() => {
      const event = new MessageEvent('message', {
        data: { version: 1, requestId: request.requestId, epoch: request.epoch, revision: request.revision, ok: true, data },
      })
      listeners.forEach(listener => listener(event))
      if (update) setTimeout(emitSnapshot, 0)
    })
    const webview = {
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: (_type, listener) => listeners.delete(listener),
      postMessage: request => {
        if (request.command !== 'state.get') commands.push({ command: request.command, payload: request.payload })
        if (request.command === 'state.get') return reply(request, structuredClone(state))
        if (request.command === 'host.toggle-bgm') state.host.bgmMuted = !state.host.bgmMuted
        if (request.command === 'session.start') {
          state.session.state = 'Playing'
          state.session.label = '0:00'
          state.session.phases = state.session.phases.map((phase, index) => ({ ...phase, isCurrent: index === 0, isPast: false }))
        }
        if (request.command === 'session.advance') {
          state.session.phases = state.session.phases.map((phase, index) => ({ ...phase, isCurrent: index === 1, isPast: index < 1 }))
          state.session.phaseTitle = state.session.phases[1]?.title ?? state.session.phaseTitle
        }
        if (request.command === 'host.confirm-correction') {
          state.host.pendingCorrection = null
          reply(request, { accepted: true, command: request.command }, true)
          setTimeout(() => {
            state.session.phaseTitle = '公开讨论'
            state.session.phases = state.session.phases.map((phase, index) => ({ ...phase, isCurrent: index === 3, isPast: index < 3 }))
            state.session.actions = [
              { command: 'session.advance', label: '进入 · 第二轮搜证', enabled: true },
              { command: 'session.pause-resume', label: '暂停', enabled: true },
            ]
            state.host.messages.push({ id: 'flow-change', author: '', text: '进入 · 公开讨论', speechState: 'Done', speechNote: '', canReplay: false })
            state.host.messages.push({ id: 'flow-adjusted', author: '流程已调整', text: '由「第一轮搜证」调至「公开讨论」。', speechState: 'Done', speechNote: '', canReplay: false })
            emitSnapshot()
          }, 340)
          return
        }
        if (request.command === 'host.dismiss-correction') state.host.pendingCorrection = null
        reply(request, { accepted: true, command: request.command }, true)
      },
    }
    Object.defineProperty(window, '__paletaleMode', { value: 'shell', writable: false })
    Object.defineProperty(window, '__paletaleContext', { value: Object.freeze({ epoch, revision }), writable: false })
    Object.defineProperty(window, '__parityHarness', {
      value: {
        setSnapshot: patch => {
          if (patch.page) state.page = patch.page
          if (patch.session) Object.assign(state.session, patch.session)
          if (patch.host) Object.assign(state.host, patch.host)
          if (patch.setup) Object.assign(state.setup, patch.setup)
          if ('tablet' in patch) state.tablet = patch.tablet
          emitSnapshot()
        },
        getCommands: () => commands.slice(),
      },
      writable: false,
    })
    Object.defineProperty(window, 'chrome', { value: { webview }, writable: false })
  }, state)

  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin === 'https://paletale.local') {
      const fontPath = decodeURIComponent(url.pathname)
      const fontMarker = '/node_modules/@fontsource/'
      if (fontPath.includes(fontMarker) && /\.woff2?$/.test(fontPath)) {
        const packagePath = fontPath.slice(fontPath.indexOf('/node_modules/') + '/node_modules/'.length)
        const file = path.join(root, 'apps', 'pc-ui', 'node_modules', ...packagePath.split('/'))
        const body = await readFile(file)
        await route.fulfill({ status: 200, contentType: path.extname(file) === '.woff2' ? 'font/woff2' : 'font/woff', body })
        return
      }
      const response = await page.request.get(`http://127.0.0.1:${process.env.PARITY_PORT ?? '5182'}${url.pathname}${url.search}`)
      await route.fulfill({ status: response.status(), headers: response.headers(), body: await response.body() })
    } else if (url.origin === `http://127.0.0.1:${process.env.PARITY_PORT ?? '5182'}`) {
      await route.continue()
    } else {
      await route.abort()
    }
  })
  await page.goto('https://paletale.local/index.html')
  try {
    await page.getByTestId('production-app').waitFor({ timeout: 10000 })
  } catch (error) {
    process.stderr.write(`未加载生产壳层 ${scene}/${theme}: ${(await page.locator('body').innerText()).slice(0, 1000)}\n`)
    throw error
  }
  await page.evaluate(() => document.fonts.ready)
  return page
}

async function hoverLocator(page, locator) {
  const box = await locator.boundingBox()
  if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
}

async function waitForUiSettle(page) {
  await page.evaluate(async () => {
    if (document.fonts) await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
}

async function waitForElapsed(page, started, targetMs) {
  const remaining = targetMs - (Date.now() - started)
  if (remaining <= 0) return
  await page.waitForFunction(
    deadline => performance.now() >= deadline,
    await page.evaluate(ms => performance.now() + ms, remaining),
  )
}

async function assertViewportGeometry(page, label) {
  const geom = await page.evaluate(() => {
    const doc = document.documentElement
    const bodyRect = document.body.getBoundingClientRect()
    return {
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      scrollHeight: doc.scrollHeight,
      clientHeight: doc.clientHeight,
      bodyWidth: bodyRect.width,
      bodyHeight: bodyRect.height,
    }
  })
  if (geom.bodyWidth <= 0 || geom.bodyHeight <= 0) {
    throw new Error(`${label}: rendered body boundingBox is empty (${geom.bodyWidth}x${geom.bodyHeight})`)
  }
  if (geom.scrollWidth > geom.clientWidth + 1) {
    throw new Error(`${label}: horizontal overflow detected (${geom.scrollWidth} > ${geom.clientWidth})`)
  }
}

async function prepareStaticState(page, scene) {
  if (scene === 'p3s3') {
    await page.getByRole('button', { name: /打开全剧目录/ }).click()
    await page.getByRole('button', { name: '第 15 环，搜证环节' }).waitFor({ state: 'visible' })
    await page.getByRole('button', { name: '第 15 环，搜证环节' }).click()
    await page.mouse.move(10, 10)
  } else if (scene === 'p3s4') {
    await page.getByRole('button', { name: '记录' }).click()
    await page.getByRole('button', { name: '同意' }).waitFor({ state: 'visible' })
    await page.getByRole('button', { name: '同意' }).click()
    await waitForUiSettle(page)
  } else if (scene === 'p3s5') {
    await page.getByRole('button', { name: '模型与思考档位' }).click()
    await setEffort(page, 3)
    await page.getByRole('menuitem', { name: /Opus 4\.6/ }).click()
    await page.mouse.move(10, 10)
  } else if (scene === 'p3s6') {
    await page.getByRole('button', { name: '更多主持操作' }).click()
    await page.getByRole('menuitem', { name: '静音背景音乐' }).click()
    await page.mouse.move(10, 10)
  }
  await waitForUiSettle(page)
}

async function setEffort(page, value) {
  await page.getByRole('slider', { name: '思考档位' }).evaluate((element, next) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(element, String(next))
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
  await page.waitForFunction(() => document.querySelector('.p3-effort-value')?.textContent === '深度')
}

function paste(sourceImage, targetImage, dx, dy = 0) {
  for (let y = 0; y < sourceImage.height; y++) {
    const from = y * sourceImage.width * 4
    const to = ((dy + y) * targetImage.width + dx) * 4
    sourceImage.data.copy(targetImage.data, to, from, from + sourceImage.width * 4)
  }
}

async function png(file) {
  return PNG.sync.read(await readFile(file))
}

async function writeStatic(scene, theme, appBuffer) {
  const base = await png(path.join(source, 'parity', 'baseline', `${scene}-${theme}.png`))
  const actual = PNG.sync.read(appBuffer)
  const diff = new PNG({ width, height })
  pixelmatch(base.data, actual.data, diff.data, width, height, { threshold: .1, includeAA: true })
  const row = new PNG({ width: width * 3, height })
  paste(base, row, 0)
  paste(actual, row, width)
  paste(diff, row, width * 2)
  await writeFile(path.join(output, `${scene}-${theme}.png`), PNG.sync.write(row))
}

function motionSchedule(page, scene) {
  if (scene === 'p3s1') {
    return [
      {
        at: 1500,
        run: async () => {
          const state = snapshotFor(scene, 'night')
          state.session.state = 'Prepared'
          state.session.label = '准备开局'
          state.session.actions.unshift({ command: 'session.start', label: '开始本局', enabled: true })
          await page.evaluate(next => window.__parityHarness.setSnapshot({ session: next.session, tablet: next.tablet }), state)
        },
      },
      { at: 4500, run: () => page.getByRole('button', { name: '开始本局' }).click() },
    ]
  }
  if (scene === 'p3s2') {
    const events = []
    for (let i = 1; i <= 55; i++) {
      const at = 400 + Math.round(i * 93)
      const sec = Math.round(155 * (1 - i / 56))
      const text = sec <= 0
        ? '倒计时结束。'
        : `倒计时 ${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`
      events.push({ at, run: () => page.evaluate(status => window.__parityHarness.setSnapshot({ host: { countdownStatus: status } }), text) })
    }
    return events
  }
  if (scene === 'p3s3') {
    return [
      { at: 500, run: () => page.getByRole('button', { name: /打开全剧目录/ }).click() },
      { at: 1500, run: () => hoverLocator(page, page.getByRole('button', { name: '第 9 环，搜证环节' })) },
      { at: 2200, run: () => hoverLocator(page, page.getByRole('button', { name: '第 15 环，搜证环节' })) },
      { at: 2900, run: () => hoverLocator(page, page.getByRole('button', { name: '第 27 环，投票指认' })) },
      {
        at: 3500,
        run: async () => {
          await page.getByRole('button', { name: '第 15 环，搜证环节' }).click()
          await page.mouse.move(10, 10)
        },
      },
    ]
  }
  if (scene === 'p3s4') {
    return [{ at: 3000, run: () => page.getByRole('button', { name: '同意' }).click() }]
  }
  if (scene === 'p3s5') {
    return [
      { at: 1000, run: () => page.getByRole('button', { name: '模型与思考档位' }).click() },
      { at: 2000, run: () => setEffort(page, 3) },
      {
        at: 3500,
        run: async () => {
          await page.getByRole('menuitem', { name: /Opus 4\.6/ }).click()
          await page.mouse.move(10, 10)
        },
      },
    ]
  }
  if (scene === 'p3s6') {
    return [
      { at: 600, run: () => page.getByRole('button', { name: '更多主持操作' }).click() },
      { at: 1200, run: () => hoverLocator(page, page.getByRole('menuitem', { name: '要一条提示' })) },
      { at: 1650, run: () => hoverLocator(page, page.getByRole('menuitem', { name: '重播', exact: true })) },
      { at: 2100, run: () => hoverLocator(page, page.getByRole('menuitem', { name: '静音背景音乐' })) },
      { at: 2500, run: () => page.getByRole('menuitem', { name: '静音背景音乐' }).click() },
      { at: 3200, run: () => page.mouse.move(10, 10) },
    ]
  }
  return []
}

async function writeMotion(browser, scene) {
  const page = await openPage(browser, scene, 'night', scene === 'p3s1', true)
  if (scene === 'p3s4') {
    await page.getByRole('button', { name: '记录' }).click()
    await waitForUiSettle(page)
  }
  const timeline = [
    ...motionSchedule(page, scene).map(item => ({ time: item.at, order: 0, run: item.run })),
    ...frameTimes.map(time => ({ time, order: 1, capture: true })),
  ].sort((a, b) => a.time - b.time || a.order - b.order)
  const started = Date.now()
  const captures = []
  for (const step of timeline) {
    await waitForElapsed(page, started, step.time)
    if (step.run) await step.run()
    if (step.capture) {
      await assertViewportGeometry(page, `${scene}@${step.time}ms`)
      captures.push(await page.screenshot())
    }
  }
  const appFrames = await Promise.all(captures)
  // 标准版式：一行 21 格设计稿 + 一行 21 格 app，单格 288x180（1152x720 四分之一）
  const tileWidth = width / 4
  const tileHeight = height / 4
  const motion = new PNG({ width: tileWidth * frameTimes.length, height: tileHeight * 2 })
  const shrink = (image, dx, dy = 0) => {
    for (let y = 0; y < tileHeight; y++) for (let x = 0; x < tileWidth; x++) {
      const from = ((y * 4) * image.width + x * 4) * 4
      const to = ((dy + y) * motion.width + dx + x) * 4
      motion.data.set(image.data.subarray(from, from + 4), to)
    }
  }
  for (let index = 0; index < frameTimes.length; index++) {
    const stamp = String(frameTimes[index]).padStart(4, '0')
    const baseline = await png(path.join(source, 'parity', 'frames', scene, `night-${stamp}.png`))
    shrink(baseline, index * tileWidth)
    shrink(PNG.sync.read(appFrames[index]), index * tileWidth, tileHeight)
  }
  await writeFile(path.join(output, `${scene}-motion.png`), PNG.sync.write(motion))
  await page.close()
}

async function runResponsiveCheck(browser, dir) {
  await mkdir(dir, { recursive: true })
  const viewports = [
    { name: '1366x768', width: 1366, height: 768 },
    { name: '1920x1080', width: 1920, height: 1080 },
    { name: '1536x864', width: 1536, height: 864 },
    { name: '922x576', width: 922, height: 576 },
  ]
  for (const scene of allScenes) {
    for (const vp of viewports) {
      const page = await openPage(browser, scene, 'night')
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await prepareStaticState(page, scene)
      const metrics = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
        scrollH: document.documentElement.scrollHeight,
        clientH: document.documentElement.clientHeight,
      }))
      const ok = metrics.scrollW <= metrics.clientW && metrics.scrollH <= metrics.clientH
      process.stdout.write(`响应式 ${scene} @ ${vp.name}: ${ok ? '无溢出' : `溢出(${metrics.scrollW}x${metrics.scrollH} > ${metrics.clientW}x${metrics.clientH})`}\n`)
      if (!ok) {
        throw new Error(`响应式 ${scene} @ ${vp.name} 溢出: ${metrics.scrollW}x${metrics.scrollH} > ${metrics.clientW}x${metrics.clientH}`)
      }
      await assertViewportGeometry(page, `${scene}-${vp.name}`)
      await page.screenshot({ path: path.join(dir, `${scene}-${vp.name}.png`) })
      await page.close()
    }
  }
}

await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
try {
  for (const scene of scenes) {
    for (const theme of ['night', 'day']) {
      const page = await openPage(browser, scene, theme)
      await prepareStaticState(page, scene)
      await assertViewportGeometry(page, `${scene}-${theme}`)
      await writeStatic(scene, theme, await page.screenshot())
      await page.close()
    }
    await writeMotion(browser, scene)
    process.stdout.write(`${scene}: 夜场、日场与动效对照已生成\n`)
  }
  if (process.env.P3_RESPONSIVE_OUT) {
    await runResponsiveCheck(browser, process.env.P3_RESPONSIVE_OUT)
  }
} finally {
  await browser.close()
}
