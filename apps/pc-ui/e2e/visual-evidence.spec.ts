import { test, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

// 代理字体等大文件的路由回调可能在测试结束后才返回，结束时放掉在途路由
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })
import { join } from 'node:path'

test('五类页面双主题放映厅实测截图及离线资源清单', async ({ page }, info) => {
  test.setTimeout(90000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  expect(execFileSync('git', ['status', '--porcelain', '--untracked-files=normal', '--', '.'], { encoding: 'utf8' }).trim(), '截图必须来自干净的工作区').toBe('')
  const dir = info.outputPath('visual-' + sha)
  mkdirSync(dir, { recursive: true })

  const external: string[] = []
  await page.route('**/*', async route => {
    const u = new URL(route.request().url())
    if (u.origin === 'https://paletale.local') {
      const target = 'http://127.0.0.1:4173' + u.pathname + u.search
      const res = await page.request.get(target)
      await route.fulfill({ status: res.status(), headers: res.headers(), body: await res.body() })
    } else if (u.origin === 'http://127.0.0.1:4173') {
      await route.continue()
    } else {
      external.push(route.request().url())
      await route.abort()
    }
  })

  await page.addInitScript(() => {
    const epoch = '11111111-1111-4111-8111-111111111111'
    let revision = 1

    const libraryRows = [
      { key: { packageId: 'script-01', packageVersion: '1.0', identity: 'h1' }, title: '示例剧目一', playerCount: 6, canStart: true },
      { key: { packageId: 'script-02', packageVersion: '1.0', identity: 'h2' }, title: '示例剧目二', playerCount: 5, canStart: true },
      { key: { packageId: 'script-03', packageVersion: '1.0', identity: 'h3' }, title: '示例剧目三', playerCount: 4, canStart: false },
      { key: { packageId: 'script-04', packageVersion: '1.0', identity: 'h4' }, title: '示例剧目四', playerCount: 6, canStart: true }
    ]

    const previews: Record<string, unknown> = {
      'script-01': {
        key: libraryRows[0].key,
        title: '示例剧目一',
        playerCount: 6,
        canStart: true,
        materialCount: 48,
        synopsis: '合成测试剧目简介：用于校验海报墙排版、字号阶梯与无远程字体离线加载表现。',
        roles: [
          { name: '一号位', description: '公开角色设定示例' },
          { name: '二号位', description: null },
          { name: '三号位', description: null },
          { name: '四号位', description: null },
          { name: '五号位', description: null },
          { name: '六号位', description: null }
        ],
        phases: [
          { title: '开场' }, { title: '阅读剧本' }, { title: '第一轮搜证' },
          { title: '公开讨论' }, { title: '第二轮搜证' }, { title: '投票' }, { title: '揭秘' }
        ]
      }
    }

    const state = {
      page: 'library',
      session: {
        hasSession: true,
        sessionId: 'sess-1',
        revision: 1,
        state: 'Running',
        label: '1:12',
        title: '示例剧目一',
        phaseTitle: '第一轮搜证',
        guidance: '',
        status: '',
        statusIsSuccess: true,
        phases: [
          { number: 1, title: '开场', isCurrent: false, isPast: true, status: '已完成' },
          { number: 2, title: '阅读剧本', isCurrent: false, isPast: true, status: '已完成' },
          { number: 3, title: '第一轮搜证', isCurrent: true, isPast: false, status: '46%' },
          { number: 4, title: '公开讨论', isCurrent: false, isPast: false, status: '未开始' },
          { number: 5, title: '第二轮搜证', isCurrent: false, isPast: false, status: '未开始' },
          { number: 6, title: '投票', isCurrent: false, isPast: false, status: '未开始' },
          { number: 7, title: '揭秘', isCurrent: false, isPast: false, status: '未开始' }
        ],
        conditions: [],
        pendingMaterials: ['地点甲 · 3 张'],
        releasedMaterials: ['地点乙 · 2 张'],
        revealedText: null,
        restartWarning: null,
        actions: [
          { command: 'session.advance', label: '进入公开讨论', enabled: true },
          { command: 'session.release', label: '发地点甲的卡', enabled: true },
          { command: 'session.pause-resume', label: '暂停', enabled: true },
          { command: 'session.restart', label: '重新开始', enabled: true }
        ]
      },
      host: {
        isBusy: false,
        isGenerating: true,
        isSpeaking: true,
        canSend: true,
        dictationAvailable: true,
        isListening: false,
        dictationHint: '',
        inputText: '',
        status: '就绪',
        contextUsage: '上下文 41%',
        pendingCorrection: null as string | null,
        messages: [
          { id: 'm1', author: 'DM', text: '好，阅读时间到。请大家把角色本翻到最后一页。', speechState: 'Done', speechNote: '', canReplay: false },
          { id: 'e1', author: '', text: '进入 第一轮搜证', speechState: 'None', speechNote: '', canReplay: false },
          { id: 'm2', author: 'DM', text: '第一轮搜证开始，可搜地点有五处，每人可以搜两处。', speechState: 'Done', speechNote: '朗读完', canReplay: true },
          { id: 'm3', author: '玩家', text: '我先搜地点甲和地点乙可以吗？', speechState: 'None', speechNote: '', canReplay: false },
          { id: 'm4', author: 'DM', text: '可以。地点甲和地点乙已记在你名下，线索卡马上出现在你的平板上。下一位想去哪里？', speechState: 'Speaking', speechNote: '', canReplay: true }
        ],
        actions: [
          { command: 'host.confirm-correction', label: '确认更正', enabled: true },
          { command: 'host.dismiss-correction', label: '取消更正', enabled: true }
        ],
        dictationPartial: '',
        dictationLevel: 0,
        dictationProcessing: false
      },
      setup: {
        modelId: 'claude/sonnet-5.5',
        voiceId: 'zh-CN-XiaoxiaoNeural',
        autoRead: true,
        lightTheme: false,
        zoom: 1,
        contextTokens: 32768,
        busy: false,
        discovering: false,
        status: '已保存',
        models: [
          { id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] }
        ],
        voices: [
          { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 温柔' }
        ],
        chatWidth: 'Wide',
        mineruExecutable: '',
        ocrPythonPath: '',
        hostPrompt: '示例主持提示词',
        flowPrompt: '示例流程提示词',
        canExportLogs: true
      },
      wizard: {
        step: 'Groups',
        label: '分清材料',
        folderSelected: true,
        title: '示例剧目一',
        playerCount: 6,
        status: '每组材料归到一类，平板据此分发。',
        progress: '62%',
        readiness: '还有 1 组没归类',
        busy: false,
        groups: [
          { name: '角色本 · 一号位', pageCount: 24, kind: 'Role', options: [{ value: 'Role', label: '角色本' }, { value: 'Handbook', label: '组织者手册' }, { value: 'Clue', label: '线索卡' }] },
          { name: '组织者手册', pageCount: 36, kind: 'Handbook', options: [{ value: 'Role', label: '角色本' }, { value: 'Handbook', label: '组织者手册' }, { value: 'Clue', label: '线索卡' }] },
          { name: '线索卡 第一轮', pageCount: 18, kind: 'Clue', options: [{ value: 'Role', label: '角色本' }, { value: 'Handbook', label: '组织者手册' }, { value: 'Clue', label: '线索卡' }] },
          { name: '未命名 07.pdf', pageCount: 2, kind: 'Unknown', options: [{ value: 'Unknown', label: '待确认' }, { value: 'Clue', label: '线索卡' }] }
        ],
        flow: [],
        layers: [],
        draftPages: [],
        cards: [],
        hasBlankFiles: false,
        blankFilesConfirmed: false,
        publicLayerReviewConfirmed: false,
        actions: [
          { command: 'wizard.back', label: '上一步', enabled: true },
          { command: 'wizard.next', label: '下一步', enabled: true },
          { command: 'wizard.cancel', label: '取消导入', enabled: true }
        ]
      },
      tablet: {
        running: true,
        summary: '已加入 5 / 6：一号位、二号位、三号位、四号位、六号位',
        status: '已开 · 192.168.1.20:5180',
        error: null,
        localUrl: 'http://192.168.1.20:5180',
        joinedRoles: ['一号位', '二号位', '三号位', '四号位', '六号位'],
        addresses: ['http://192.168.1.20:5180'],
        selectedAddress: 'http://192.168.1.20:5180',
        roles: [],
        grantStatus: ''
      }
    }

    const defaultHost = structuredClone(state.host)
    const defaultSession = structuredClone(state.session)
    const defaultTablet = structuredClone(state.tablet)

    const worstSpeech = '各位玩家请注意，现在正式进入第一轮现场搜证期。本轮共开放五处可查区域，每位玩家可按顺序选择两处进行查验。已选定的区域线索卡会同步推送至各自平板，请勿将仅限个人查看的资料直接朗读给未获授权的同伴。若在时间线比对中发现钟楼守卫与码头电报记录存在前后冲突，请先记下具体时刻与证物编号，留待稍后公开情报集中讨论环节再行对质。目前待发材料共有五组，主持人会依各位口头申请逐项发放。请一号角色甲位先说明本轮打算搜查的首个地点，其余玩家可借此核对自己的手牌与已知不在场证明，如对某条时间线记录存疑也可先标出，准备完毕后请立即开始搜证。'
    const worstPhases = [
      { number: 1, title: '序幕开场背景宣读', isCurrent: false, isPast: true, status: '已完成' },
      { number: 2, title: '全员领本安静阅读', isCurrent: false, isPast: true, status: '已完成' },
      { number: 3, title: '首轮自我介绍陈述', isCurrent: false, isPast: true, status: '已完成' },
      { number: 4, title: '第一轮现场搜证期', isCurrent: true, isPast: false, status: '46%' },
      { number: 5, title: '公开情报集中讨论', isCurrent: false, isPast: false, status: '未开始' },
      { number: 6, title: '第二轮深入搜证期', isCurrent: false, isPast: false, status: '未开始' },
      { number: 7, title: '终局推理对质辩论', isCurrent: false, isPast: false, status: '未开始' },
      { number: 8, title: '全员纸笔匿名投票', isCurrent: false, isPast: false, status: '未开始' },
      { number: 9, title: '真相揭秘与复盘页', isCurrent: false, isPast: false, status: '未开始' }
    ]
    const worstRoles = ['一号角色甲位', '二号角色乙位', '三号角色丙位', '四号角色丁位', '五号角色戊位', '六号角色己位']
    const worstMaterials = ['现场线索甲组', '现场线索乙组', '现场线索丙组', '现场线索丁组', '现场线索戊组']

    const listeners = new Set<(event: MessageEvent) => void>()
    const emitSnapshot = () => {
      revision++
      const msg = new MessageEvent('message', { data: { kind: 'snapshot', version: 1, epoch, revision, data: structuredClone(state) } })
      listeners.forEach(fn => fn(msg))
    }

    Object.defineProperty(window, '__setPendingCorrection', {
      value: (text: string | null) => {
        state.host.pendingCorrection = text
        emitSnapshot()
      },
      writable: false
    })
    Object.defineProperty(window, '__setWorstCase', {
      value: (enabled: boolean) => {
        if (enabled) {
          state.session = {
            ...structuredClone(defaultSession),
            title: '合成演示剧目：雾夜钟楼长标题排版验证',
            phaseTitle: '第一轮现场搜证期',
            phases: worstPhases,
            pendingMaterials: worstMaterials,
            releasedMaterials: ['公共背景简报'],
            actions: [
              { command: 'session.advance', label: '进入公开讨论', enabled: true },
              { command: 'session.release', label: '发待发材料', enabled: true },
              { command: 'session.pause-resume', label: '暂停', enabled: true },
              { command: 'session.restart', label: '重新开始', enabled: true }
            ]
          }
          state.host = {
            ...structuredClone(defaultHost),
            isGenerating: false,
            isSpeaking: false,
            pendingCorrection: null,
            messages: [
              { id: 'wm1', author: 'DM', text: '全员已完成自我介绍与第一轮线索分配准备。', speechState: 'Done', speechNote: '朗读完', canReplay: true },
              { id: 'wm2', author: '玩家', text: '请问本轮每名玩家最多可以申请查看几处现场线索？', speechState: 'None', speechNote: '', canReplay: false },
              { id: 'wm3', author: 'DM', text: worstSpeech, speechState: 'Done', speechNote: '朗读完', canReplay: true }
            ]
          }
          state.tablet = {
            ...structuredClone(defaultTablet),
            joinedRoles: worstRoles,
            summary: '已加入 6 / 6：' + worstRoles.join('、')
          }
        } else {
          state.session = structuredClone(defaultSession)
          state.host = structuredClone(defaultHost)
          state.tablet = structuredClone(defaultTablet)
        }
        emitSnapshot()
      },
      writable: false
    })
    Object.defineProperty(window, '__paletaleMode', { value: 'shell', writable: false })
    Object.defineProperty(window, '__paletaleContext', { value: Object.freeze({ epoch, revision }), writable: false })
    Object.defineProperty(window, 'chrome', {
      value: {
        webview: {
          addEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.add(fn),
          removeEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.delete(fn),
          postMessage: (req: { requestId: string; epoch: string; revision: number; command: string; payload: Record<string, unknown> }) => {
            const reply = (data: unknown, pushSnapshot = false) => {
              queueMicrotask(() => {
                const msg = new MessageEvent('message', {
                  data: { version: 1, requestId: req.requestId, epoch: req.epoch, revision: req.revision, ok: true, data }
                })
                listeners.forEach(fn => fn(msg))
                if (pushSnapshot) setTimeout(emitSnapshot, 0)
              })
            }
            if (req.command === 'state.get') {
              reply(structuredClone(state))
              return
            }
            if (req.command === 'library.list') {
              reply(libraryRows)
              return
            }
            if (req.command === 'library.preview') {
              const key = req.payload as { packageId: string }
              reply(previews[key.packageId] ?? {
                key: req.payload,
                title: '示例剧目',
                playerCount: 5,
                canStart: true,
                materialCount: 24,
                synopsis: null,
                roles: [],
                phases: [{ title: '开场' }, { title: '搜证' }, { title: '揭秘' }]
              })
              return
            }
            if (req.command === 'nav.library') state.page = 'library'
            else if (req.command === 'nav.host') state.page = 'host'
            else if (req.command === 'nav.settings') state.page = 'settings'
            else if (req.command === 'wizard.open') state.page = 'wizard'
            else if (req.command === 'wizard.cancel') state.page = 'library'
            else if (req.command === 'settings.save') {
              const p = req.payload as { lightTheme?: boolean }
              if (typeof p.lightTheme === 'boolean') state.setup.lightTheme = p.lightTheme
            }
            reply({ accepted: true, command: req.command }, true)
          }
        }
      },
      writable: false
    })
  })

  await page.goto('https://paletale.local/index.html')
  await page.evaluate(() => document.fonts.ready)
  await expect(page.getByTestId('production-app')).toBeVisible()

  const shots: string[] = []
  const capture = async (name: string) => {
    await page.waitForTimeout(280)
    await expect(page.locator('.production-error')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const file = name + '.png'
    await page.screenshot({ path: join(dir, file), animations: 'disabled' })
    shots.push(join(dir, file))
  }

  for (const theme of ['dark', 'light'] as const) {
    if (theme === 'light') {
      await page.getByRole('button', { name: '切换主题' }).click()
      await expect(page.getByTestId('production-app')).toHaveAttribute('data-theme', 'light')
    }

    // 1. 剧本库
    await page.getByRole('button', { name: '剧本库', exact: true }).click()
    await expect(page.getByRole('heading', { name: '示例剧目一' })).toBeVisible()
    await capture(`${theme}-01-library`)

    // 2. 主持台默认态（确保记录抽屉与确认条关闭）
    await page.evaluate(() => {
      const w = window as unknown as { __setWorstCase: (on: boolean) => void; __setPendingCorrection: (t: string | null) => void }
      w.__setWorstCase(false)
      w.__setPendingCorrection(null)
    })
    await page.getByRole('button', { name: '主持', exact: true }).click()
    const logBtn = page.getByRole('button', { name: '记录', exact: true })
    if ((await logBtn.getAttribute('aria-pressed')) === 'true') await logBtn.click()
    await expect(page.getByRole('heading', { name: '第一轮搜证' })).toBeVisible()
    // 视觉锚点守护：防止功能开发或局部 UI 改版时意外改掉主题底色、右侧玻璃场控卡或中央大字幕。
    // 如本次已获用户批准调整视觉风格并确认过前后对比图，请同步更新下方基线常量或传 ALLOW_VISUAL_BASELINE_CHANGE=1。
    if (process.env.ALLOW_VISUAL_BASELINE_CHANGE !== '1') {
      const anchor = await page.evaluate(() => {
        const rootStyle = getComputedStyle(document.documentElement)
        const drawer = document.querySelector('.fy-drawer')
        const now = document.querySelector('.fy-now')
        return {
          bg: rootStyle.getPropertyValue('--bg').trim().toLowerCase(),
          drawerIsGlass: drawer?.classList.contains('fy-glass') ?? false,
          drawerWidth: drawer ? Math.round(drawer.getBoundingClientRect().width) : 0,
          nowFont: now ? getComputedStyle(now).fontFamily : ''
        }
      })
      const expectedBg = theme === 'dark' ? '#1b0a0e' : '#f3ece2'
      expect(anchor.bg, `检测到 ${theme} 主题底色漂移（若已获用户批准改色并确认前后对比图，请更新基线）`).toBe(expectedBg)
      expect(anchor.drawerIsGlass, '右侧场控面板应保持圆角玻璃卡片（未批准不得改版）').toBe(true)
      expect(anchor.drawerWidth, '右侧场控面板宽度异常偏窄（未批准不得压扁）').toBeGreaterThanOrEqual(240)
      expect(anchor.nowFont, '中央字幕应保持原有衬线体（未批准不得改字体）').toMatch(/ZCOOL XiaoWei|serif/i)
    }
    await capture(`${theme}-02-host`)

    // 3. 主持台记录 + 打字 + 确认条
    await page.evaluate(() => (window as unknown as { __setPendingCorrection: (t: string | null) => void }).__setPendingCorrection('把「第二轮搜证」并入「公开讨论」，当前时间偏紧。'))
    await logBtn.click()
    await expect(page.getByRole('complementary', { name: '本局记录' })).toBeVisible()
    await expect(page.getByRole('textbox', { name: '主持输入' })).toBeVisible()
    await expect(page.getByRole('region', { name: '流程调整确认' })).toBeVisible()
    await capture(`${theme}-03-host-log-type-propose`)

    // 3b. 主持台最坏情况文案（18字标题 / 260字主持词 / 9环×8字 / 6角色×6字 / 5待发材料）
    await logBtn.click()
    await page.evaluate(() => (window as unknown as { __setWorstCase: (on: boolean) => void }).__setWorstCase(true))
    await expect(page.getByRole('heading', { name: '第一轮现场搜证期' })).toBeVisible()
    await expect(page.getByText('现场线索戊组')).toBeVisible()
    await expect(page.getByText('六号角色己位')).toBeVisible()
    await capture(`${theme}-06-host-worst`)
    await page.evaluate(() => (window as unknown as { __setWorstCase: (on: boolean) => void }).__setWorstCase(false))

    // 4. 设置
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await expect(page.getByRole('heading', { name: '设置' })).toBeVisible()
    await capture(`${theme}-04-settings`)

    // 5. 导入向导
    await page.getByRole('button', { name: '剧本库', exact: true }).click()
    await page.getByRole('button', { name: '导入剧本', exact: true }).click()
    await expect(page.getByRole('heading', { name: '分清材料' })).toBeVisible()
    await capture(`${theme}-05-wizard`)
    await page.getByRole('button', { name: '取消导入', exact: true }).click()
  }

  expect(external).toEqual([])
  expect(shots).toHaveLength(12)
  writeFileSync(
    join(dir, 'manifest.json'),
    JSON.stringify({ sha, viewport: page.viewportSize(), browser: info.project.use.browserName, shots, external }, null, 2)
  )
})
