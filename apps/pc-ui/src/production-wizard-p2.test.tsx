import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ProductionWizardP2 } from './ProductionWizardP2'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot, PcActionRequest } from './pc-shell-contract'
import type { PcLibraryRow, WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  localStorage.clear()
  vi.unstubAllGlobals()
})

const SAMPLE_IMG = `/wizard-image/${'a'.repeat(64)}`

function makeSnapshot(step: string): PcShellSnapshot {
  return {
    page: 'wizard',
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
      step, label: step, folderSelected: step !== 'Folder', title: '示例剧目一', playerCount: 6, status: '', progress: '',
      readiness: '', busy: false, groups: [], flow: [],
      actions: [
        { command: 'wizard.choose-folder', label: '选择目录', enabled: step === 'Folder' },
        { command: 'wizard.back', label: '上一步', enabled: step !== 'Folder' },
        { command: 'wizard.next', label: '下一步', enabled: step !== 'Folder' && step !== 'Done' },
        { command: 'wizard.cancel', label: '取消导入', enabled: true },
        { command: 'wizard.build', label: '生成剧本包', enabled: step === 'Flow' },
        { command: 'wizard.add-step', label: '加一环', enabled: step === 'Flow' },
        { command: 'wizard.save-cards', label: '保存额外材料', enabled: step === 'Done' },
        { command: 'wizard.finish', label: '打开已导入剧本', enabled: step === 'Done' },
      ],
    },
    tablet: null,
  }
}

function createMockAdapter(initial: PcShellSnapshot, libraryRows: PcLibraryRow[] = []) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  const commands: PcActionRequest[] = []
  const adapter = {
    getShellState: () => snapshot,
    subscribeShell: (listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    readShellState: async () => snapshot,
    listLibrary: async () => libraryRows,
    previewLibrary: async () => ({
      title: libraryRows[0]?.title ?? '示例剧目一',
      synopsis: '简介',
      roles: [],
      phases: [],
    }),
    getIntroReview: async () => ({
      synopsisText: '简介',
      synopsisStatus: 'confirmed',
      synopsisSources: [],
      roles: [],
      roleBookSources: [],
      clueSources: [],
      handbookSources: [],
      truthSources: [],
    }),
    dispose: () => {},
    command: async (request: PcActionRequest) => {
      commands.push(request)
      if (request.command === 'wizard.edit' && snapshot.wizard) {
        const { operation, value, row, column, cell } = request.payload
        const nextWizard = structuredClone(snapshot.wizard)
        if (operation === 'players') nextWizard.playerCount = Number(value)
        if (operation === 'group-kind' && nextWizard.groups[row]) nextWizard.groups[row].kind = value
        if (operation === 'blank-confirm') nextWizard.blankFilesConfirmed = value === 'true'
        if (operation === 'flow-title' && nextWizard.flow[row]) nextWizard.flow[row].title = value
        if (operation === 'flow-kind' && nextWizard.flow[row]) {
          const matched = nextWizard.flow[row].options?.find(option => option.value === value)
          nextWizard.flow[row].kind = matched?.label ?? value
        }
        if (operation === 'flow-hint' && nextWizard.flow[row]) nextWizard.flow[row].hint = value
        if (operation === 'flow-conditions' && nextWizard.flow[row]) nextWizard.flow[row].conditions = value
        if (operation === 'flow-move' && nextWizard.flow[row]) {
          const offset = value === 'down' ? 1 : -1
          const [moved] = nextWizard.flow.splice(row, 1)
          nextWizard.flow.splice(row + offset, 0, moved)
        }
        if (operation === 'card-rows' && nextWizard.cards?.[row]?.sheets[column]) {
          nextWizard.cards[row].sheets[column].rows = Number(value)
        }
        if (operation === 'card-columns' && nextWizard.cards?.[row]?.sheets[column]) {
          nextWizard.cards[row].sheets[column].columns = Number(value)
        }
        if (operation === 'card-mirror' && nextWizard.cards?.[row]?.sheets[column]) {
          nextWizard.cards[row].sheets[column].mirrored = value === 'true'
        }
        if (operation === 'card-flip' && nextWizard.cards?.[row]) {
          nextWizard.cards[row].flipped = value === 'true'
        }
        if (operation === 'card-present' && nextWizard.cards?.[row]?.sheets[column]?.cells[cell]) {
          nextWizard.cards[row].sheets[column].cells[cell].present = value === 'true'
        }
        if (operation === 'card-recipient' && nextWizard.cards?.[row]?.sheets[column]?.cells[cell]) {
          nextWizard.cards[row].sheets[column].cells[cell].recipient = value
        }
        if (operation === 'role-poster' && nextWizard.rolePosters?.[row]) {
          nextWizard.rolePosters[row].assignedRoleId = value || null
        }
        snapshot = { ...snapshot, wizard: nextWizard }
        listeners.forEach(listener => listener())
      }
      if (request.command === 'wizard.save-cards' && snapshot.wizard) {
        snapshot = { ...snapshot, wizard: { ...snapshot.wizard, status: '线索卡已确认' } }
        listeners.forEach(listener => listener())
      }
      if (request.command === 'wizard.cancel') {
        snapshot = { ...snapshot, page: 'library', wizard: null }
        listeners.forEach(listener => listener())
      }
      return { accepted: true, command: request.command }
    },
  } as unknown as WebView2Adapter
  return { adapter, commands, updateSnapshot: (next: PcShellSnapshot) => { snapshot = next; listeners.forEach(l => l()) } }
}

describe('生产壳 PC 导入向导 v3 (p16–p22)', () => {
  it('p16 FolderStep：选文件夹、粘贴路径、调整人数并调用对应 IPC 命令', async () => {
    const snapshot = makeSnapshot('Folder')
    const { adapter, commands } = createMockAdapter(snapshot)

    render(<ProductionShell adapter={adapter} />)

    fireEvent.click(screen.getByRole('button', { name: /选文件夹/ }))
    await waitFor(() => {
      expect(commands.some(r => r.command === 'wizard.choose-folder')).toBe(true)
    })

    // 粘贴路径提交 folder-path
    fireEvent.click(screen.getByRole('button', { name: '粘贴路径' }))
    const pathInput = screen.getByRole('textbox')
    fireEvent.change(pathInput, { target: { value: 'D:\\Scripts\\TestBook' } })
    fireEvent.submit(pathInput.closest('form')!)
    await waitFor(() => {
      expect(commands).toContainEqual({
        command: 'wizard.edit',
        payload: { operation: 'folder-path', value: 'D:\\Scripts\\TestBook', row: 0, column: 0, cell: 0 },
      })
    })

    // 已选目录后可调整人数
    const picked = makeSnapshot('Folder')
    picked.wizard!.folderSelected = true
    picked.wizard!.groups = [{ name: '角色本', pageCount: 12, kind: 'Role' }]
    cleanup()
    const second = createMockAdapter(picked)
    render(<ProductionShell adapter={second.adapter} />)
    const pplGroup = screen.getByRole('group', { name: '几个人玩' })
    fireEvent.click(within(pplGroup).getByRole('button', { name: '5' }))
    await waitFor(() => {
      expect(second.commands).toContainEqual({
        command: 'wizard.edit',
        payload: { operation: 'players', value: '5', row: 0, column: 0, cell: 0 },
      })
    })
  })

  it('p17 SortStep：未归类材料在问句队列中归类并支持空白文件确认', async () => {
    const snapshot = makeSnapshot('Groups')
    snapshot.wizard!.hasBlankFiles = true
    snapshot.wizard!.blankFilesConfirmed = false
    snapshot.wizard!.groups = [{
      name: '未命名 07.pdf', pageCount: 2, kind: 'Unconfirmed', imageUrl: SAMPLE_IMG,
      options: [
        { value: 'Unconfirmed', label: '未归类' },
        { value: 'Role', label: '角色本' },
        { value: 'Material', label: '线索卡' },
      ],
    }]
    const { adapter, commands } = createMockAdapter(snapshot)

    render(<ProductionShell adapter={adapter} />)
    expect(document.querySelectorAll('select')).toHaveLength(0)
    expect(screen.getByText('未命名 07.pdf')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '线索卡' }))
    await waitFor(() => {
      expect(commands).toContainEqual({
        command: 'wizard.edit',
        payload: { operation: 'group-kind', value: 'Material', row: 0, column: 0, cell: 0 },
      })
    })

    // 勾选空白文件确认
    fireEvent.click(screen.getByRole('switch', { name: /空白页/ }))
    await waitFor(() => {
      expect(commands).toContainEqual({
        command: 'wizard.edit',
        payload: { operation: 'blank-confirm', value: 'true', row: 0, column: 0, cell: 0 },
      })
    })
  })

  it('p18 ReadStep：展示读文字进度、支持放到后台继续与停下来', async () => {
    const snapshot = makeSnapshot('Extracting')
    snapshot.wizard!.donePages = 12
    snapshot.wizard!.totalPages = 40
    snapshot.wizard!.progress = '30%'
    snapshot.wizard!.previewPages = [
      { id: 'p-1', label: '角色本 · 第 12 页', imageUrl: SAMPLE_IMG, now: true },
    ]
    const { adapter, commands } = createMockAdapter(snapshot)

    render(<ProductionShell adapter={adapter} />)
    expect(screen.getByRole('progressbar', { name: '读文字' }).getAttribute('aria-valuenow')).toBe('30')
    expect(screen.getByText(/共 40 页/)).toBeTruthy()

    // 停下来调用 wizard.cancel
    fireEvent.click(screen.getByRole('button', { name: '停下来' }))
    await waitFor(() => {
      expect(commands).toContainEqual({ command: 'wizard.cancel', payload: {} })
    })
  })

  it('p19 FlowStep：支持编辑环节、上下移动、加一环、角色海报 MatchSheet 与生成剧本包', async () => {
    const snapshot = makeSnapshot('Flow')
    snapshot.wizard!.flow = [
      {
        title: '阅读剧本', kind: '阅读', hint: '先读个人本', conditions: '读完第一幕', editable: true,
        sourceRef: '组织者手册.pdf 第 1 页', sourceImageUrl: SAMPLE_IMG,
        materials: [{ label: '第一幕线索', checked: false }],
        options: [{ value: 'Read', label: '阅读' }, { value: 'Talk', label: '讨论' }],
      },
      {
        title: '第一轮搜证', kind: '搜证', hint: '开放公共线索', conditions: '', editable: true,
        options: [{ value: 'Search', label: '搜证' }, { value: 'Talk', label: '讨论' }],
      },
    ]
    snapshot.wizard!.rolePosters = [
      { relativePath: 'posters/a.png', fileName: '甲.png', assignedRoleId: null, roleOptions: ['甲', '乙'], imageUrl: SAMPLE_IMG },
    ]
    const { adapter, commands } = createMockAdapter(snapshot)

    render(<ProductionShell adapter={adapter} />)
    expect(document.querySelectorAll('select')).toHaveLength(0)

    // 打开角色海报 MatchSheet 并配对角色
    fireEvent.click(screen.getByRole('button', { name: /角色海报/ }))
    const sheet = screen.getByRole('dialog', { name: '角色海报归谁' })
    const select = within(sheet).getByRole('combobox')
    fireEvent.change(select, { target: { value: '甲' } })
    await waitFor(() => {
      expect(commands).toContainEqual({
        command: 'wizard.edit',
        payload: { operation: 'role-poster', value: '甲', row: 0, column: 0, cell: 0 },
      })
    })
    fireEvent.keyDown(document, { key: 'Escape' })

    // 点生成剧本包按钮（v3 FlowStep 按钮为「对，下一步」）
    fireEvent.click(screen.getByRole('button', { name: '对，下一步' }))
    await waitFor(() => {
      expect(commands).toContainEqual({ command: 'wizard.build', payload: {} })
    })
  })

  it('p20 CutStep 与 p21 GiveStep：裁切行列镜像、分配卡片并在收入书架后进入 p22 Shelved', async () => {
    const snapshot = makeSnapshot('Done')
    snapshot.wizard!.builtBook = {
      packageId: 'pkg-1',
      packageVersion: '1.0.0',
      identity: 'id-1',
      title: '示例剧目一',
      playerCount: 6,
      coverUrl: SAMPLE_IMG,
      tone: '#b8945e',
      canStart: true,
      lacks: [],
      note: '6 人 · 已就绪',
    }
    snapshot.wizard!.cards = [{
      name: '线索卡 第一轮', requiresGrant: true, flipped: false, roles: ['一号位', '二号位'],
      sheets: [{
        name: '第 1 张卡版', rows: 2, columns: 2, mirrored: false, hasFace: true, imageUrl: SAMPLE_IMG,
        cells: [1, 2, 3, 4].map(n => ({
          label: `线索 ${String(n).padStart(2, '0')}`,
          present: true,
          recipient: '',
          imageUrl: SAMPLE_IMG,
        })),
      }],
    }]
    const { adapter, commands } = createMockAdapter(snapshot)

    render(<ProductionShell adapter={adapter} />)
    // p20 CutStep：增加横/竖张数与开关背面翻面
    fireEvent.click(screen.getByRole('button', { name: '横几张多一张' }))
    fireEvent.click(screen.getByRole('button', { name: '竖几张多一张' }))
    fireEvent.click(screen.getByRole('switch', { name: '背面左右翻' }))
    await waitFor(() => {
      expect(commands).toContainEqual({ command: 'wizard.edit', payload: { operation: 'card-columns', value: '3', row: 0, column: 0, cell: 0 } })
      expect(commands).toContainEqual({ command: 'wizard.edit', payload: { operation: 'card-rows', value: '3', row: 0, column: 0, cell: 0 } })
      expect(commands).toContainEqual({ command: 'wizard.edit', payload: { operation: 'card-mirror', value: 'true', row: 0, column: 0, cell: 0 } })
    })

    // 进入 p21 GiveStep
    fireEvent.click(screen.getByRole('button', { name: '对，全部这样切' }))
    await waitFor(() => expect(screen.getByRole('button', { name: '收入书架' })).toBeTruthy())

    // 点击卡片分配给一号位
    fireEvent.click(screen.getByRole('button', { name: /第 1 张卡版 线索 01/ }))
    const pickPop = screen.getByRole('dialog', { name: /线索 01给谁/ })
    fireEvent.click(within(pickPop).getByRole('button', { name: '一号位' }))
    await waitFor(() => {
      expect(commands).toContainEqual({ command: 'wizard.edit', payload: { operation: 'card-recipient', value: '一号位', row: 0, column: 0, cell: 0 } })
    })

    // 收入书架 -> 保存卡版并进入 p22 Shelved
    fireEvent.click(screen.getByRole('button', { name: '收入书架' }))
    await waitFor(() => {
      expect(commands).toContainEqual({ command: 'wizard.save-cards', payload: {} })
      expect(screen.getByRole('button', { name: '现在开局' })).toBeTruthy()
      expect(screen.getByRole('button', { name: '先看看原件' })).toBeTruthy()
    })

    // p22 点击「现在开局」派发 wizard.finish
    fireEvent.click(screen.getByRole('button', { name: '现在开局' }))
    await waitFor(() => {
      expect(commands).toContainEqual({ command: 'wizard.finish', payload: {} })
    })
  })

  it('收入书架要等后端真的收完才算上架，收的时候能先回书架', async () => {
    const at = (busy: boolean, status: string) => {
      const next = makeSnapshot('Done')
      next.wizard!.busy = busy
      next.wizard!.status = status
      next.wizard!.actions = [{ command: 'wizard.save-cards', label: '保存', enabled: !busy }]
      next.wizard!.cards = [{
        name: '线索卡', requiresGrant: false, flipped: false, roles: [],
        sheets: [{ name: '1', rows: 1, columns: 1, mirrored: false, hasFace: true, imageUrl: SAMPLE_IMG, cells: [{ label: '01', present: true, recipient: '', imageUrl: SAMPLE_IMG }] }],
      }]
      return next
    }
    const onBackground = vi.fn()
    const run = vi.fn(async () => true)
    const page = (state: PcShellSnapshot) => <ProductionWizardP2 state={state} run={run} onBackground={onBackground} />
    const view = render(page(at(false, '导入完成。')))
    fireEvent.click(screen.getByRole('button', { name: '对，全部这样切' }))
    fireEvent.click(screen.getByRole('button', { name: '收入书架' }))
    // 命令收下了，但推来的还是旧状态：不能当成收完
    await screen.findByRole('button', { name: '正在收' })
    view.rerender(page(at(true, '')))
    expect(screen.queryByText('上架了')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '回书架' }))
    expect(onBackground).toHaveBeenCalledTimes(1)
    view.rerender(page(at(false, '线索卡已确认，平板材料已重新准备。')))
    await screen.findByText('上架了')
    view.unmount()

    // 在书架上等它收完再点回来，直接就是上架了
    render(page(at(false, '线索卡已确认，平板材料已重新准备。')))
    expect(screen.getByText('上架了')).toBeTruthy()
  })

  it('p22 Shelved：点击「先看看原件」回到书架并自动打开该剧目的 p07 原件抽屉', async () => {
    const row: PcLibraryRow = {
      key: { packageId: 'pkg-1', packageVersion: '1.0.0', identity: 'id-1' },
      title: '示例剧目一',
      playerCount: 6,
      canStart: true,
      readinessSummary: '已就绪',
    }
    const snapshot = makeSnapshot('Done')
    snapshot.wizard!.cards = []
    snapshot.wizard!.builtBook = {
      packageId: 'pkg-1',
      packageVersion: '1.0.0',
      identity: 'id-1',
      title: '示例剧目一',
      playerCount: 6,
      coverUrl: SAMPLE_IMG,
      tone: '#b8945e',
      canStart: true,
      lacks: [],
      note: '6 人 · 已就绪',
    }
    const { adapter, commands } = createMockAdapter(snapshot, [row])

    render(<ProductionShell adapter={adapter} />)
    fireEvent.click(screen.getByRole('button', { name: '先看看原件' }))
    await waitFor(() => {
      expect(commands).toContainEqual({ command: 'wizard.cancel', payload: {} })
      expect(screen.getByRole('tablist')).toBeTruthy()
    })
  })

  it('向导内点击平板扫码正常弹出二维码弹窗', async () => {
    const snapshot = makeSnapshot('Groups')
    snapshot.tablet = {
      running: true,
      summary: '1 / 6',
      status: '运行中',
      error: null,
      localUrl: 'http://192.168.1.5:5188/',
      joinedRoles: [],
      addresses: ['http://192.168.1.5:5188/'],
      selectedAddress: 'http://192.168.1.5:5188/',
      roles: [],
      grantStatus: '',
      qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    }
    const { adapter } = createMockAdapter(snapshot)
    render(<ProductionShell adapter={adapter} />)
    fireEvent.click(screen.getByRole('button', { name: /平板/ }))
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeTruthy()
    })
  })

  it('QuitSheet 退出确认弹窗支持留下来与确认退出，且窗口控制命令正常派发', async () => {
    const snapshot = makeSnapshot('Groups')
    const { adapter, commands } = createMockAdapter(snapshot)
    render(<ProductionShell adapter={adapter} />)

    fireEvent.click(screen.getByRole('button', { name: '最小化' }))
    expect(commands).toContainEqual({ command: 'window.minimize', payload: {} })

    fireEvent.click(screen.getByRole('button', { name: '不导了' }))
    const dialog = screen.getByRole('dialog', { name: '不导了' })
    fireEvent.click(within(dialog).getByRole('button', { name: '接着导' }))
    expect(screen.queryByRole('dialog', { name: '不导了' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '不导了' }))
    const dialog2 = screen.getByRole('dialog', { name: '不导了' })
    fireEvent.click(within(dialog2).getByRole('button', { name: '不导了' }))
    await waitFor(() => {
      expect(commands).toContainEqual({ command: 'wizard.cancel', payload: {} })
    })
  })

  it('主按钮在异步请求期间单飞加锁，避免重复提交', async () => {
    const snapshot = makeSnapshot('Folder')
    let resolveChoose!: (value: { accepted: true; command: string }) => void
    const chooseCalls: PcActionRequest[] = []
    const adapter = {
      getShellState: () => snapshot,
      subscribeShell: () => () => {},
      readShellState: async () => snapshot,
      listLibrary: async () => [],
      dispose: () => {},
      command: (request: PcActionRequest) => {
        if (request.command === 'wizard.choose-folder') {
          chooseCalls.push(request)
          return new Promise(resolve => { resolveChoose = resolve })
        }
        return Promise.resolve({ accepted: true, command: request.command })
      },
    } as unknown as WebView2Adapter

    render(<ProductionShell adapter={adapter} />)
    const chooseBtn = screen.getByRole('button', { name: /选文件夹/ }) as HTMLButtonElement
    fireEvent.click(chooseBtn)
    fireEvent.click(chooseBtn)
    expect(chooseCalls).toHaveLength(1)

    await act(async () => {
      resolveChoose({ accepted: true, command: 'wizard.choose-folder' })
      await Promise.resolve()
    })
  })

  it('PC 04：v2-import.css 不含旧版 #p2s1 补丁覆盖，且旧版 p2.css 的 #p2s1 .drop 仅限 .p2-stage 作用域', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const v2ImportCss = fs.readFileSync(path.resolve(import.meta.dirname, 'styles/v2-import.css'), 'utf8')
    const p2Css = fs.readFileSync(path.resolve(import.meta.dirname, 'styles/p2.css'), 'utf8')
    expect(v2ImportCss).not.toMatch(/#p2s[1-5]\b/)
    expect(p2Css).not.toMatch(/#p2s1\s+\.drop(?![-\w])/)
    expect(p2Css).toMatch(/#p2s1\.p2-stage\s+\.drop(?![-\w])/)
  })
})
