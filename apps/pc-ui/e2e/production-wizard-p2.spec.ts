import { expect, test, type Page } from '@playwright/test'

test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

async function mountProductionWizard(page: Page, origin = 'http://127.0.0.1:4173') {
  const external: string[] = []
  const failedResponses: Array<{ url: string; status: number }> = []
  const fontRequests: string[] = []

  // 生成 1x1 占位 PNG 字节用于 mock /wizard-image/<64-hex>
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  )

  page.on('response', res => {
    const url = res.url()
    if (res.status() >= 400 && (url.startsWith('https://paletale.local') || url.startsWith(origin))) {
      failedResponses.push({ url, status: res.status() })
    }
  })

  await page.route('**/*', async route => {
    const rawUrl = route.request().url()
    const u = new URL(rawUrl)
    if (u.pathname.endsWith('.woff') || u.pathname.endsWith('.woff2')) fontRequests.push(rawUrl)
    if (u.origin === 'https://paletale.local' && /^\/wizard-image\/[a-f0-9]{64}$/.test(u.pathname)) {
      await route.fulfill({ status: 200, contentType: 'image/png', body: tinyPng })
      return
    }
    if (u.origin === 'https://paletale.local') {
      const target = origin + u.pathname + u.search
      const res = await page.request.get(target)
      await route.fulfill({ status: res.status(), headers: res.headers(), body: await res.body() })
    } else if (u.origin === origin) {
      await route.continue()
    } else {
      external.push(rawUrl)
      await route.abort()
    }
  })

  await page.addInitScript(() => {
    const epoch = '33333333-3333-4333-8333-333333333333'
    let revision = 1
    const sampleImg = `/wizard-image/${'a'.repeat(64)}`
    const commands: Array<{ command: string; payload: Record<string, unknown> }> = []
    const categories = [
      { value: 'Unconfirmed', label: '未归类' },
      { value: 'Role', label: '角色本' },
      { value: 'Material', label: '线索卡' },
      { value: 'Organizer', label: '组织者手册' },
      { value: 'Truth', label: '真相手册' },
    ]
    const groupsFolder = [
      { name: '角色本 · 全六位.pdf', pageCount: 24, kind: 'Role', options: categories, imageUrl: sampleImg, note: '24 页' },
      { name: '组织者手册.pdf', pageCount: 36, kind: 'Organizer', options: categories, imageUrl: sampleImg, note: '36 页' },
      { name: '线索卡 第一轮.pdf', pageCount: 18, kind: 'Material', options: categories, imageUrl: sampleImg, note: '18 页' },
      { name: '未命名 07.pdf', pageCount: 2, kind: 'Unconfirmed', options: categories, imageUrl: sampleImg, note: '2 页' },
    ]
    const flowTitles = ['阅读剧本', '开场陈述', '集中讨论', '第一轮搜证', '投票揭秘']
    const flowKinds = ['阅读', '陈述', '讨论', '搜证', '投票']
    const roles = ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位']

    const state = {
      page: 'wizard' as 'library' | 'host' | 'settings' | 'wizard',
      session: {
        hasSession: false, sessionId: null, revision: 1, state: 'None', label: '', title: '', phaseTitle: '',
        guidance: '', status: '', statusIsSuccess: true, phases: [], conditions: [], pendingMaterials: [],
        releasedMaterials: [], revealedText: null, restartWarning: null, actions: [],
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: false, canSend: false, dictationAvailable: false,
        isListening: false, dictationHint: '', inputText: '', status: '', contextUsage: '', pendingCorrection: null,
        messages: [], actions: [],
      },
      setup: {
        modelId: '', voiceId: '', autoRead: false, lightTheme: true, zoom: 1, contextTokens: 32768,
        busy: false, discovering: false, status: '', models: [], voices: [],
      },
      wizard: {
        step: 'Folder',
        label: '选文件夹',
        folderSelected: false,
        title: '示例剧目一',
        playerCount: 5,
        status: '',
        progress: '',
        readiness: '',
        busy: false,
        groups: [] as typeof groupsFolder,
        flow: flowTitles.map((title, index) => ({
          title, kind: flowKinds[index], hint: '按组织者手册说明进行。', editable: true,
          conditions: '', conditionsRemoved: false, canDelete: true,
          sourceRef: `组织者手册.pdf 第 ${index + 1} 页`,
          sourceImageUrl: sampleImg,
          options: flowKinds.map(label => ({ value: label, label })),
          materials: [{ label: `组织者手册 · 第 ${index + 1} 页`, checked: true }],
        })),
        layers: [],
        draftPages: [1, 2, 3].map(n => ({ label: `第 ${n} 页`, checked: n === 1 })),
        cards: [{
          name: '线索卡 第一轮',
          requiresGrant: true,
          flipped: false,
          roles,
          sheets: [{
            name: '第 1 张卡版',
            rows: 2,
            columns: 2,
            mirrored: false,
            hasFace: true,
            imageUrl: sampleImg,
            cells: Array.from({ length: 4 }, (_, index) => ({
              label: `线索 ${String(index + 1).padStart(2, '0')}`,
              present: true,
              recipient: index === 0 ? '' : roles[index],
              imageUrl: sampleImg,
            })),
          }],
        }],
        hasBlankFiles: false,
        blankFilesConfirmed: true,
        publicLayerReviewConfirmed: true,
        donePages: 24,
        totalPages: 48,
        previewPages: [
          { id: 'p-1', label: '角色本 · 第 24 页', imageUrl: sampleImg, now: true },
        ],
        builtBook: {
          packageId: 'pkg-demo-1',
          packageVersion: '1.0.0',
          identity: 'id-demo-1',
          title: '示例剧目一',
          playerCount: 6,
          coverUrl: sampleImg,
          tone: '#b8945e',
          canStart: true,
          lacks: [] as string[],
          note: '6 人 · 已就绪',
        },
        actions: [
          { command: 'wizard.choose-folder', label: '选择目录', enabled: true },
          { command: 'wizard.back', label: '上一步', enabled: false },
          { command: 'wizard.next', label: '下一步', enabled: false },
          { command: 'wizard.build', label: '生成剧本包', enabled: false },
          { command: 'wizard.add-step', label: '加一环', enabled: false },
          { command: 'wizard.cancel', label: '取消导入', enabled: true },
          { command: 'wizard.save-cards', label: '保存额外材料', enabled: true },
          { command: 'wizard.finish', label: '打开已导入剧本', enabled: true },
        ],
      },
      tablet: null,
    }

    const syncActions = () => {
      const step = state.wizard.step
      const setEnabled = (command: string, enabled: boolean) => {
        const action = state.wizard.actions.find(item => item.command === command)
        if (action) action.enabled = enabled
      }
      setEnabled('wizard.choose-folder', step === 'Folder')
      setEnabled('wizard.back', step !== 'Folder')
      setEnabled(
        'wizard.next',
        step === 'Folder' ? state.wizard.folderSelected : step === 'Groups' ? state.wizard.groups.every(g => g.kind !== 'Unconfirmed') : step === 'Flow',
      )
      setEnabled('wizard.build', step === 'Flow')
      setEnabled('wizard.add-step', step === 'Flow')
    }

    const listeners = new Set<(event: MessageEvent) => void>()
    const emitSnapshot = () => {
      revision += 1
      const msg = new MessageEvent('message', { data: { kind: 'snapshot', version: 1, epoch, revision, data: structuredClone(state) } })
      listeners.forEach(fn => fn(msg))
    }

    Object.defineProperty(window, '__p2Commands', { value: () => commands.slice(), writable: false })
    Object.defineProperty(window, '__advanceExtractingToFlow', {
      value: () => {
        state.wizard.step = 'Flow'
        state.wizard.busy = false
        syncActions()
        emitSnapshot()
      },
      writable: false,
    })
    Object.defineProperty(window, '__paletaleMode', { value: 'shell', writable: false })
    Object.defineProperty(window, '__paletaleContext', { value: Object.freeze({ epoch, revision }), writable: false })
    Object.defineProperty(window, 'chrome', {
      value: {
        webview: {
          addEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.add(fn),
          removeEventListener: (_type: string, fn: (event: MessageEvent) => void) => listeners.delete(fn),
          postMessage: (req: { requestId: string; epoch: string; revision: number; command: string; payload: Record<string, unknown> }) => {
            if (req.command !== 'state.get') commands.push({ command: req.command, payload: req.payload })
            const reply = (data: unknown, pushSnapshot = false) => {
              queueMicrotask(() => {
                const msg = new MessageEvent('message', {
                  data: { version: 1, requestId: req.requestId, epoch: req.epoch, revision: req.revision, ok: true, data },
                })
                listeners.forEach(fn => fn(msg))
                if (pushSnapshot) setTimeout(emitSnapshot, 0)
              })
            }
            if (req.command === 'state.get') { reply(structuredClone(state)); return }
            if (req.command === 'library.list') { reply([]); return }
            if (req.command === 'settings.theme') state.setup.lightTheme = Boolean(req.payload.lightTheme)
            if (req.command === 'wizard.choose-folder') {
              state.wizard.folderSelected = true
              state.wizard.groups = structuredClone(groupsFolder)
            }
            if (req.command === 'wizard.next') {
              if (state.wizard.step === 'Folder') {
                state.wizard.step = 'Groups'
              } else if (state.wizard.step === 'Groups') {
                state.wizard.step = 'Extracting'
                state.wizard.progress = '50%'
              } else if (state.wizard.step === 'Flow') {
                state.wizard.step = 'Done'
              }
            }
            if (req.command === 'wizard.build') {
              state.wizard.step = 'Done'
            }
            if (req.command === 'wizard.back') {
              if (state.wizard.step === 'Groups') state.wizard.step = 'Folder'
              else if (state.wizard.step === 'Flow') state.wizard.step = 'Groups'
              else if (state.wizard.step === 'Done') state.wizard.step = 'Flow'
            }
            if (req.command === 'wizard.edit') {
              const { operation, value, row, column, cell } = req.payload as { operation: string; value: string; row: number; column: number; cell: number }
              if (operation === 'players') state.wizard.playerCount = Number(value)
              if (operation === 'group-kind') state.wizard.groups[row].kind = value
              if (operation === 'flow-title') state.wizard.flow[row].title = value
              if (operation === 'flow-kind') state.wizard.flow[row].kind = value
              if (operation === 'flow-move') {
                const [moved] = state.wizard.flow.splice(row, 1)
                state.wizard.flow.splice(row + (value === 'down' ? 1 : -1), 0, moved)
              }
              if (operation === 'card-rows') state.wizard.cards[row].sheets[column].rows = Number(value)
              if (operation === 'card-columns') state.wizard.cards[row].sheets[column].columns = Number(value)
              if (operation === 'card-mirror') state.wizard.cards[row].sheets[column].mirrored = value === 'true'
              if (operation === 'card-recipient') state.wizard.cards[row].sheets[column].cells[cell].recipient = value
            }
            if (req.command === 'wizard.save-cards' || req.command === 'wizard.finish') {
              state.wizard.status = '线索卡已确认'
            }
            syncActions()
            reply({ accepted: true, command: req.command }, true)
          },
        },
      },
      writable: false,
    })
  })

  await page.goto('https://paletale.local/index.html')
  await page.evaluate(() => document.fonts.ready)
  await expect(page.getByRole('heading', { name: '剧本放在哪' })).toBeVisible()
  return { external, failedResponses, fontRequests }
}

test('生产壳导入向导 v3 p16-p22 全流程交互、双主题切换与无外部请求', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1440, height: 820 })
  const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin
  const { external, failedResponses } = await mountProductionWizard(page, origin)
  const captureDir = process.env.WIZARD_SCREENSHOT_DIR

  const snap = async (name: string) => {
    if (captureDir) {
      await expect(page.locator('.v3')).toBeVisible()
      await page.screenshot({ path: `${captureDir}/${name}`, animations: 'disabled' })
    }
  }

  // p16: 选文件夹 & 人数
  await expect(page.getByRole('heading', { name: '剧本放在哪' })).toBeVisible()
  await page.getByRole('button', { name: /选文件夹/ }).click()
  await page.getByRole('group', { name: '几个人玩' }).getByRole('button', { name: '6' }).click()
  await snap('wizard-p16-folder.png')
  await page.getByRole('button', { name: '下一步' }).click()

  // p17: 归类
  await expect(page.getByText('未命名 07.pdf')).toBeVisible()
  await expect(page.locator('select:not([aria-hidden="true"]):visible')).toHaveCount(0)
  await snap('wizard-p17-sort.png')
  await page.getByRole('button', { name: '线索卡' }).click()
  await expect(page.getByRole('button', { name: '开始读文字' })).toBeEnabled()
  await page.getByRole('button', { name: '开始读文字' }).click()

  // p18: 读文字
  await expect(page.getByRole('progressbar', { name: '读文字' })).toBeVisible()
  await snap('wizard-p18-read.png')
  await page.evaluate(() => (window as unknown as { __advanceExtractingToFlow: () => void }).__advanceExtractingToFlow())

  // p19: 核对流程
  await expect(page.getByRole('heading', { name: /5 个环节/ })).toBeVisible()
  await snap('wizard-p19-flow.png')
  await page.getByRole('button', { name: '对，下一步' }).click()

  // p20: 卡片裁切
  await expect(page.getByRole('heading', { name: '这样切对吗' })).toBeVisible()
  await snap('wizard-p20-cut.png')
  await page.getByRole('button', { name: '横几张多一张' }).click()
  await page.getByRole('button', { name: '对，全部这样切' }).click()

  // p21: 分给谁
  await expect(page.getByRole('heading', { name: '这组卡要私下发给谁' })).toBeVisible()
  await snap('wizard-p21-give.png')
  await page.getByRole('button', { name: '收入书架' }).click()

  // p22: 上架了
  await expect(page.getByRole('button', { name: '现在开局' })).toBeVisible()
  await expect(page.getByRole('button', { name: '先看看原件' })).toBeVisible()
  await snap('wizard-p22-shelved.png')

  // 双主题切换
  await page.getByRole('button', { name: '切换日夜' }).click()
  await expect(page.getByTestId('production-app')).toHaveAttribute('data-theme', 'dark')

  expect(external).toEqual([])
  expect(failedResponses).toEqual([])
})
