import { expect, test, type Page } from '@playwright/test'

test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }) })

async function mountProductionWizard(page: Page, origin = 'http://127.0.0.1:4173') {
  const external: string[] = []
  const failedResponses: Array<{ url: string; status: number }> = []
  const fontRequests: string[] = []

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
    const commands: Array<{ command: string; payload: Record<string, unknown> }> = []
    const categories = [
      { value: 'Unknown', label: '未归类' },
      { value: 'Role', label: '角色本' },
      { value: 'Clue', label: '线索卡' },
      { value: 'Handbook', label: '流程手册' },
    ]
    const groupsFolder = [
      { name: '角色本 · 全六位.pdf', pageCount: 24, kind: 'Role', options: categories },
      { name: '组织者手册.pdf', pageCount: 36, kind: 'Handbook', options: categories },
      { name: '线索卡 第一轮.pdf', pageCount: 18, kind: 'Clue', options: categories },
      { name: '未命名 07.pdf', pageCount: 2, kind: 'Unknown', options: categories },
    ]
    const groupsClassify = [
      { name: '角色本 · 1-3号位.pdf', pageCount: 12, kind: 'Role', options: categories },
      { name: '角色本 · 4-6号位.pdf', pageCount: 12, kind: 'Role', options: categories },
      { name: '线索卡 第一轮.pdf', pageCount: 18, kind: 'Clue', options: categories },
      { name: '组织者手册.pdf', pageCount: 36, kind: 'Handbook', options: categories },
      { name: '未命名 07.pdf', pageCount: 2, kind: 'Unknown', options: categories },
    ]
    const flowTitles = ['阅读剧本', '开场陈述', '集中讨论', '第一轮搜证', '投票揭秘']
    const flowKinds = ['阅读', '陈述', '讨论', '搜证', '投票']
    const flowPages = [[1, 2, 3], [1, 2, 3], [2, 3, 4], [1, 2, 3, 4, 5], [4, 5]]
    const citedPages = [1, 2, 4, 2, 5]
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
        modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768,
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
          options: flowKinds.map(label => ({ value: label, label })),
          materials: flowPages[index].map(pageNumber => ({ label: `组织者手册 · 第 ${pageNumber} 页`, checked: pageNumber === citedPages[index] })),
        })),
        layers: [],
        draftPages: [1, 2, 3, 4, 5].map(pageNumber => ({ label: `第 ${pageNumber} 页`, checked: pageNumber === 2 })),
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
            cells: Array.from({ length: 6 }, (_, index) => ({
              label: `线索 ${String(index + 1).padStart(2, '0')}`,
              present: true,
              recipient: index < 2 ? '' : roles[index],
            })),
          }],
        }],
        hasBlankFiles: false,
        blankFilesConfirmed: false,
        publicLayerReviewConfirmed: false,
        actions: [
          { command: 'wizard.choose-folder', label: '选择目录', enabled: true },
          { command: 'wizard.back', label: '上一步', enabled: false },
          { command: 'wizard.next', label: '下一步', enabled: false },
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
        step === 'Folder' ? state.wizard.folderSelected : step === 'Groups' ? state.wizard.groups.every(g => g.kind !== 'Unknown') : step === 'Flow',
      )
    }

    const listeners = new Set<(event: MessageEvent) => void>()
    const emitSnapshot = () => {
      revision += 1
      const msg = new MessageEvent('message', { data: { kind: 'snapshot', version: 1, epoch, revision, data: structuredClone(state) } })
      listeners.forEach(fn => fn(msg))
    }

    Object.defineProperty(window, '__p2Commands', { value: () => commands.slice(), writable: false })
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
            if (req.command === 'settings.theme') state.setup.lightTheme = Boolean(req.payload.lightTheme)
            if (req.command === 'wizard.choose-folder') {
              state.wizard.folderSelected = true
              state.wizard.groups = structuredClone(groupsFolder)
            }
            if (req.command === 'wizard.next') {
              if (state.wizard.step === 'Folder') {
                state.wizard.step = 'Groups'
                state.wizard.groups = structuredClone(groupsClassify)
              } else if (state.wizard.step === 'Groups') {
                state.wizard.step = 'Flow'
              } else if (state.wizard.step === 'Flow') {
                state.wizard.step = 'Done'
              }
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
  await expect(page.getByTestId('p2-stage')).toBeVisible()
  return { external, failedResponses, fontRequests }
}

test('生产壳导入向导 p2s1-p2s5 全流程交互、双主题、无原生控件且 WOFF2 完整加载', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1152, height: 720 })
  const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin
  const { external, failedResponses, fontRequests } = await mountProductionWizard(page, origin)

  // p2s1: 选文件夹 & 人数
  await expect(page.locator('#p2s1')).toBeVisible()
  await expect(page.getByRole('button', { name: '下一步 · 分清材料' })).toBeDisabled()
  await page.getByRole('button', { name: '选择示例文件夹' }).click()
  await expect(page.getByText('已扫描 4 组材料')).toBeVisible()
  await page.getByRole('button', { name: '增加人数' }).click()
  await expect(page.getByText('6 人局')).toBeVisible()
  await expect(page.getByRole('button', { name: '增加人数' })).toBeDisabled()
  await page.getByRole('button', { name: '下一步 · 分清材料' }).click()

  // p2s2: 分类下拉与 FLIP
  await expect(page.locator('#p2s2')).toBeVisible()
  await expect(page.locator('select:not([aria-hidden="true"]):visible')).toHaveCount(0)
  await page.getByRole('button', { name: '未命名 07.pdf 分类' }).click()
  await page.getByRole('menuitem', { name: '归类为线索卡' }).click()
  await expect(page.getByText('都归好类了')).toBeVisible()
  await page.getByRole('button', { name: '下一步 · 提取文本' }).click()

  // p2s3: 流程拖动、行内标题/类别编辑与依据展开
  await expect(page.locator('#p2s3')).toBeVisible()
  await expect(page.locator('select:not([aria-hidden="true"]):visible')).toHaveCount(0)
  await page.locator('#p2s3 .pcard[data-pid="3"]').dragTo(page.locator('#p2s3 .pcard[data-pid="2"]'))
  await expect(page.locator('#p2s3 .pcard[data-pid="2"] .p2-flow-title')).toHaveValue('第一轮搜证')
  await page.getByRole('button', { name: '查看第一轮搜证依据' }).click()
  await expect(page.locator('#p2s3 .pcard[data-pid="2"]')).toHaveClass(/ev-open/)
  await page.getByRole('button', { name: '环节1类别' }).click()
  await page.getByRole('menuitem', { name: '讨论' }).click()
  await expect(page.getByRole('button', { name: '环节1类别' })).toHaveText('讨论')
  const title1 = page.getByLabel('环节1标题')
  await title1.fill('开场共读')
  await title1.blur()
  await expect(title1).toHaveValue('开场共读')
  await page.getByRole('button', { name: '下一步 · 完成导入' }).click()

  // p2s4: 成包与卡版（日间切换验证双主题）
  await expect(page.locator('#p2s4')).toBeVisible()
  await page.getByRole('button', { name: '切换到日间主题' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.getByRole('button', { name: '增加行数' }).click()
  await expect(page.getByTestId('row-count')).toHaveText('3')
  await expect(page.getByTestId('card-total')).toHaveText('6')
  await page.getByRole('button', { name: '左右镜像' }).click()
  await expect(page.getByTestId('card-side')).toContainText('背面卡背')
  await page.getByRole('button', { name: '下一步 · 分配领取者' }).click()

  // p2s5: 分配领取者 & 完成入库
  await expect(page.locator('#p2s5')).toBeVisible()
  await page.getByRole('button', { name: '选择线索 01' }).click()
  await page.getByRole('button', { name: '分配到一号位' }).click()
  await expect(page.getByTestId('remaining-cards')).toHaveText('待分配 1 张')
  await page.getByRole('button', { name: '选择线索 02' }).click()
  await page.getByRole('button', { name: '分配到二号位' }).click()
  await expect(page.getByTestId('remaining-cards')).toHaveText('已全部分配')
  await page.getByRole('button', { name: '完成导入' }).click()
  await expect(page.locator('#p2s5')).toHaveClass(/done/)
  await expect.poll(async () => {
    const cmds = await page.evaluate(() => (window as unknown as { __p2Commands: () => Array<{ command: string }> }).__p2Commands().map(item => item.command))
    return cmds.includes('wizard.save-cards') && cmds.includes('wizard.finish')
  }).toBe(true)

  expect(external).toEqual([])
  expect(failedResponses).toEqual([])
  expect(fontRequests.filter(url => /\.woff(?:$|\?)/i.test(url))).toEqual([])
  expect(fontRequests.some(url => /\.woff2(?:$|\?)/i.test(url))).toBe(true)
})

test('PC 导入向导按锚边布局适配窗口，不整体缩放且不溢出裁切', async ({ page, baseURL }) => {
  const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin
  await mountProductionWizard(page, origin)
  for (const viewport of [
    { width: 1152, height: 720 },
    { width: 1366, height: 768 },
    { width: 1920, height: 1080 },
    { width: 922, height: 576 },
    { width: 1536, height: 864 },
  ]) {
    await page.setViewportSize(viewport)
    await expect.poll(() => page.evaluate(() => {
      const stage = document.getElementById('p2s1')!
      const rect = stage.getBoundingClientRect()
      const next = stage.querySelector('.next')!.getBoundingClientRect()
      const prev = stage.querySelector('.prev')!.getBoundingClientRect()
      const work = stage.querySelector('.work')!.getBoundingClientRect()
      const side = stage.querySelector('.side')!.getBoundingClientRect()
      return {
        fitsX: document.documentElement.scrollWidth <= window.innerWidth,
        fitsStage: rect.left >= -0.5 && rect.top >= -0.5 && rect.right <= window.innerWidth + 0.5 && rect.bottom <= window.innerHeight + 0.5,
        fitsButtons: prev.left >= 0 && next.right <= window.innerWidth + 0.5 && next.bottom <= window.innerHeight + 0.5,
        stageMatchesViewport: Math.abs(rect.width - window.innerWidth) < 0.5 && Math.abs(rect.height - window.innerHeight) < 0.5,
        transform: getComputedStyle(stage).transform,
        panelsDoNotOverlap: work.right <= side.left + 0.5,
      }
    })).toEqual({ fitsX: true, fitsStage: true, fitsButtons: true, stageMatchesViewport: true, transform: 'none', panelsDoNotOverlap: true })
  }
})

test('320px 窄窗口下 p2s1 面板纵向排布，按钮可滚动到达', async ({ page, baseURL }) => {
  const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin
  await mountProductionWizard(page, origin)
  await page.setViewportSize({ width: 320, height: 560 })

  const layout = await page.evaluate(() => {
    const wrapper = document.querySelector<HTMLElement>('.p2-wizard')!
    const stage = document.getElementById('p2s1')!
    const work = stage.querySelector<HTMLElement>('.work')!.getBoundingClientRect()
    const side = stage.querySelector<HTMLElement>('.side')!.getBoundingClientRect()
    const topbar = stage.querySelector<HTMLElement>('.topbar')!
    const stageRect = stage.getBoundingClientRect()
    return {
      viewportWidth: window.innerWidth,
      documentFits: document.documentElement.scrollWidth <= window.innerWidth,
      wrapperFits: wrapper.scrollWidth <= wrapper.clientWidth,
      stageWidth: stageRect.width,
      stageTransform: getComputedStyle(stage).transform,
      topbarFits: topbar.scrollWidth <= topbar.clientWidth,
      panelsStacked: work.bottom <= side.top + .5,
      wrapperScrollable: wrapper.scrollHeight > wrapper.clientHeight,
    }
  })

  expect(layout).toEqual({
    viewportWidth: 320,
    documentFits: true,
    wrapperFits: true,
    stageWidth: 320,
    stageTransform: 'none',
    topbarFits: true,
    panelsStacked: true,
    wrapperScrollable: true,
  })
  await page.locator('.p2-wizard').evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect(page.getByRole('button', { name: '下一步 · 分清材料' })).toBeInViewport()
})

test('reduced-motion 模式下选文件夹直接到达终态', async ({ page, baseURL }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1152, height: 720 })
  const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin
  await mountProductionWizard(page, origin)
  await page.getByRole('button', { name: '选择示例文件夹' }).click()
  await expect(page.locator('#p2s1')).toHaveClass(/loaded/)
  await expect(page.getByRole('button', { name: '下一步 · 分清材料' })).not.toHaveClass(/\boff\b/)
})
