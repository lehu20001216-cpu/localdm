import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcShellSnapshot, PcActionRequest } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  localStorage.clear()
  vi.unstubAllGlobals()
})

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
        { command: 'wizard.save-cards', label: '保存额外材料', enabled: step === 'Done' },
        { command: 'wizard.finish', label: '打开已导入剧本', enabled: step === 'Done' },
      ],
    },
    tablet: null,
  }
}

function createMockAdapter(initial: PcShellSnapshot) {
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
    dispose: () => {},
    command: async (request: PcActionRequest) => {
      commands.push(request)
      if (request.command === 'wizard.edit' && snapshot.wizard) {
        const { operation, value, row, column, cell } = request.payload
        const nextWizard = structuredClone(snapshot.wizard)
        if (operation === 'players') nextWizard.playerCount = Number(value)
        if (operation === 'group-kind' && nextWizard.groups[row]) nextWizard.groups[row].kind = value
        if (operation === 'flow-title' && nextWizard.flow[row]) nextWizard.flow[row].title = value
        if (operation === 'flow-kind' && nextWizard.flow[row]) {
          const matched = nextWizard.flow[row].options?.find(option => option.value === value)
          nextWizard.flow[row].kind = matched?.label ?? value
        }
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
        if (operation === 'card-recipient' && nextWizard.cards?.[row]?.sheets[column]?.cells[cell]) {
          nextWizard.cards[row].sheets[column].cells[cell].recipient = value
        }
        snapshot = { ...snapshot, wizard: nextWizard }
        listeners.forEach(listener => listener())
      }
      if (request.command === 'wizard.save-cards' && snapshot.wizard) {
        snapshot = { ...snapshot, wizard: { ...snapshot.wizard, status: '线索卡已确认' } }
        listeners.forEach(listener => listener())
      }
      return { accepted: true, command: request.command }
    },
  } as unknown as WebView2Adapter
  return { adapter, commands }
}

describe('生产壳 PC 导入向导 p2', () => {
  it('p2s1：在真实导入页显示文件夹舞台、调整人数并调用现有目录与人数命令', async () => {
    const snapshot = makeSnapshot('Folder')
    const { adapter, commands } = createMockAdapter(snapshot)

    render(<ProductionShell adapter={adapter} />)

    expect(screen.getByTestId('p2-stage').id).toBe('p2s1')
    fireEvent.click(screen.getByRole('button', { name: /选一个剧本文件夹/ }))
    fireEvent.click(screen.getByRole('button', { name: '减少人数' }))
    await waitFor(() => {
      expect(commands.some(request => request.command === 'wizard.choose-folder')).toBe(true)
      expect(commands.some(request => request.command === 'wizard.edit' && request.payload.operation === 'players' && request.payload.value === '5')).toBe(true)
    })
  })

  it('p2s2：将未归类材料移动到线索卡时调用现有分类命令并更新状态胶囊', async () => {
    const snapshot = makeSnapshot('Groups')
    if (!snapshot.wizard) throw new Error('wizard fixture missing')
    snapshot.wizard.groups = [{
      name: '未命名 07.pdf', pageCount: 2, kind: 'Unknown',
      options: [{ value: 'Unknown', label: '未归类' }, { value: 'Clue', label: '线索卡' }],
    }]
    const { adapter, commands } = createMockAdapter(snapshot)

    render(<ProductionShell adapter={adapter} />)
    expect(document.querySelectorAll('select')).toHaveLength(0)
    expect(screen.getByText('还有 1 组没归类')).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('button', { name: /未命名 07\.pdf/ }), { key: 'Enter' })
    fireEvent.click(screen.getByRole('menuitemradio', { name: '线索卡' }))
    await waitFor(() => {
      expect(commands.some(request => request.command === 'wizard.edit' && request.payload.operation === 'group-kind' && request.payload.value === 'Clue')).toBe(true)
      expect(screen.getByText('都归好类了')).toBeTruthy()
    })
  })

  it('p2s3：核对流程支持行内标题与类别下拉编辑、拖动重排及依据展开，且无原生 select', async () => {
    const snapshot = makeSnapshot('Flow')
    if (!snapshot.wizard) throw new Error('wizard fixture missing')
    snapshot.wizard.groups = [{ name: '组织者手册.pdf', pageCount: 12, kind: 'Handbook' }]
    snapshot.wizard.draftPages = [
      { label: '第 1 页', checked: false },
      { label: '第 2 页', checked: true },
    ]
    snapshot.wizard.flow = [
      {
        title: '阅读剧本', kind: '阅读', hint: '', editable: true,
        materials: [{ label: '组织者手册 · 第 4 页', checked: false }, { label: '组织者手册 · 第 5 页', checked: true }],
        options: [{ value: 'Read', label: '阅读' }, { value: 'Discuss', label: '讨论' }],
      },
      {
        title: '第一轮搜证', kind: '搜证', hint: '', editable: true,
        materials: [{ label: '组织者手册 · 第 2 页', checked: true }],
        options: [{ value: 'Search', label: '搜证' }, { value: 'Discuss', label: '讨论' }],
      },
    ]
    const { adapter, commands } = createMockAdapter(snapshot)

    render(<ProductionShell adapter={adapter} />)
    expect(screen.getByTestId('p2-stage').id).toBe('p2s3')
    expect(document.querySelectorAll('select')).toHaveLength(0)

    const titleInput = screen.getByLabelText('环节1标题') as HTMLInputElement
    fireEvent.change(titleInput, { target: { value: '开场读本' } })
    fireEvent.blur(titleInput)

    // 切换到第 2 环进行类别编辑、上移与依据展开
    fireEvent.click(screen.getByRole('button', { name: '第一轮搜证' }))
    const kindGroup = screen.getByRole('group', { name: '环节2类别' })
    fireEvent.click(Array.from(kindGroup.querySelectorAll('button')).find(b => b.textContent === '讨论')!)
    fireEvent.click(screen.getByRole('button', { name: '将第一轮搜证上移' }))

    await waitFor(() => {
      expect(commands.some(request => request.command === 'wizard.edit' && request.payload.operation === 'flow-title' && request.payload.value === '开场读本')).toBe(true)
      expect(commands.some(request => request.command === 'wizard.edit' && request.payload.operation === 'flow-kind' && request.payload.value === 'Discuss')).toBe(true)
      expect(commands.some(request => request.command === 'wizard.edit' && request.payload.operation === 'flow-move' && request.payload.value === 'up')).toBe(true)
    })
    fireEvent.click(screen.getByRole('button', { name: /查看第一轮搜证依据/ }))
    const evidenceDialog = screen.getByRole('dialog', { name: '核对依据页' })
    expect(evidenceDialog.textContent).toContain('组织者手册 · 第 2 页')
  })

  it('p2s3：指引与条件文本域遵循可见标签命名（SC 2.5.3）并保留每行一条辅助说明', () => {
    const snapshot = makeSnapshot('Flow')
    if (!snapshot.wizard) throw new Error('wizard fixture missing')
    snapshot.wizard.flow = [
      {
        title: '阅读剧本', kind: '阅读', hint: '先读个人剧本', conditions: '读完第一幕', editable: true,
        conditionsRemoved: false,
        materials: [{ label: '组织者手册 · 第 4 页', checked: true }],
        options: [{ value: 'Read', label: '阅读' }],
      },
      {
        title: '第一轮搜证', kind: '搜证', hint: '开放公共线索', conditions: '', editable: true,
        conditionsRemoved: true,
        materials: [{ label: '组织者手册 · 第 5 页', checked: true }],
        options: [{ value: 'Search', label: '搜证' }],
      },
    ]
    const { adapter } = createMockAdapter(snapshot)

    render(<ProductionShell adapter={adapter} />)

    const hintTextarea = screen.getByLabelText('指引') as HTMLTextAreaElement
    expect(hintTextarea.id).toBe('wizard-hint')
    expect(hintTextarea.getAttribute('aria-label')).toBeNull()

    const conditionsTextarea = screen.getByLabelText('进入下一环的条件') as HTMLTextAreaElement
    expect(conditionsTextarea.id).toBe('wizard-conditions')
    expect(conditionsTextarea.getAttribute('aria-label')).toBeNull()
    expect(conditionsTextarea.getAttribute('placeholder')).toBe('每行一条')
    expect(conditionsTextarea.getAttribute('aria-describedby')).toBe('wizard-conditions-hint')
    expect(document.getElementById('wizard-conditions-hint')?.textContent).toBe('每行一条')

    // 切换到 conditionsRemoved 为 true 的环节，验证动态标签名同步更新
    fireEvent.click(screen.getByRole('button', { name: '第一轮搜证' }))
    const removedConditionsTextarea = screen.getByLabelText('条件已移除，请复核') as HTMLTextAreaElement
    expect(removedConditionsTextarea.id).toBe('wizard-conditions')
    expect(removedConditionsTextarea.getAttribute('aria-label')).toBeNull()
    expect(removedConditionsTextarea.getAttribute('aria-describedby')).toBe('wizard-conditions-hint')
    expect(document.getElementById('wizard-conditions-hint')?.textContent).toBe('每行一条')
  })

  it('p2s4：卡版行数、列数和镜像控件调用现有卡片编辑命令', async () => {
    const snapshot = makeSnapshot('Done')
    if (!snapshot.wizard) throw new Error('wizard fixture missing')
    snapshot.wizard.cards = [{
      name: '线索卡 第一轮', requiresGrant: true, flipped: false, roles: ['一号位', '二号位'],
      sheets: [{
        name: '第 1 张卡版', rows: 2, columns: 2, mirrored: false, hasFace: true,
        cells: [1, 2, 3, 4].map(number => ({ label: `线索 ${String(number).padStart(2, '0')}`, present: true, recipient: '' })),
      }],
    }]
    const { adapter, commands } = createMockAdapter(snapshot)

    render(<ProductionShell adapter={adapter} />)
    expect(screen.getByTestId('p2-stage').id).toBe('p2s4')
    fireEvent.click(screen.getByRole('button', { name: '增加行数' }))
    fireEvent.click(screen.getByRole('button', { name: '增加列数' }))
    fireEvent.click(screen.getByRole('switch', { name: '左右镜像' }))
    await waitFor(() => {
      expect(commands.some(request => request.command === 'wizard.edit' && request.payload.operation === 'card-rows' && request.payload.value === '3')).toBe(true)
      expect(commands.some(request => request.command === 'wizard.edit' && request.payload.operation === 'card-columns' && request.payload.value === '3')).toBe(true)
      expect(commands.some(request => request.command === 'wizard.edit' && request.payload.operation === 'card-mirror' && request.payload.value === 'true')).toBe(true)
    })
  })

  it('p2s5：分配卡片后先保存卡版再完成导入', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
    const snapshot = makeSnapshot('Done')
    if (!snapshot.wizard) throw new Error('wizard fixture missing')
    snapshot.wizard.cards = [{
      name: '线索卡 第一轮', requiresGrant: true, flipped: false, roles: ['一号位', '二号位'],
      sheets: [{
        name: '第 1 张卡版', rows: 2, columns: 2, mirrored: false, hasFace: true,
        cells: [
          { label: '线索 01', present: true, recipient: '' },
          { label: '线索 02', present: true, recipient: '二号位' },
        ],
      }],
    }]
    const { adapter, commands } = createMockAdapter(snapshot)

    render(<ProductionShell adapter={adapter} />)
    fireEvent.click(screen.getByTestId('wizard-next'))
    expect(screen.getByTestId('p2-stage').id).toBe('p2s5')

    fireEvent.click(screen.getByRole('button', { name: '线索 01' }))
    fireEvent.click(screen.getByRole('button', { name: /分配到一号位/ }))

    await waitFor(() => {
      expect(commands.some(request => request.command === 'wizard.edit' && request.payload.operation === 'card-recipient' && request.payload.value === '一号位')).toBe(true)
    })

    const finishButton = screen.getByTestId('wizard-next') as HTMLButtonElement
    expect(finishButton.disabled).toBe(false)
    await act(async () => {
      fireEvent.click(finishButton)
      await Promise.resolve()
    })

    await waitFor(() => {
      const saveIndex = commands.findIndex(request => request.command === 'wizard.save-cards')
      const finishIndex = commands.findIndex(request => request.command === 'wizard.finish')
      expect(saveIndex).toBeGreaterThanOrEqual(0)
      expect(finishIndex).toBeGreaterThan(saveIndex)
    })
  })

  it('Groups 与 Flow 显式展示 readiness/status 阻塞说明并支持 blank-confirm 与流程编辑入口', async () => {
    const groupsSnap = makeSnapshot('Groups')
    groupsSnap.wizard!.status = '角色本数量超过当前人数'
    groupsSnap.wizard!.readiness = '请将角色本减至 4 份以内'
    groupsSnap.wizard!.actions = groupsSnap.wizard!.actions.map(a => a.command === 'wizard.next' ? { ...a, enabled: false } : a)
    const { adapter: groupsAdapter } = createMockAdapter(groupsSnap)

    render(<ProductionShell adapter={groupsAdapter} />)
    expect(screen.getByTestId('wizard-blockers').classList.contains('warn')).toBe(true)
    expect(screen.getByTestId('wizard-status').textContent).toBe('角色本数量超过当前人数')
    expect(screen.getByTestId('wizard-readiness').textContent).toBe('请将角色本减至 4 份以内')

    cleanup()

    const flowSnap = makeSnapshot('Flow')
    flowSnap.wizard!.status = '存在空白或纯插图文件'
    flowSnap.wizard!.readiness = '需确认空白文件不入包后才能建包'
    flowSnap.wizard!.hasBlankFiles = true
    flowSnap.wizard!.blankFilesConfirmed = false
    flowSnap.wizard!.actions = [
      ...flowSnap.wizard!.actions.map(a => a.command === 'wizard.next' ? { ...a, enabled: false } : a),
      { command: 'wizard.add-step', label: '添加环节', enabled: true },
      { command: 'wizard.confirm-public', label: '确认公共层审核', enabled: true },
    ]
    flowSnap.wizard!.flow = [
      { title: '阅读剧本', kind: '阅读', hint: '', editable: true, canDelete: true },
    ]
    const { adapter: flowAdapter, commands } = createMockAdapter(flowSnap)

    render(<ProductionShell adapter={flowAdapter} />)
    expect(screen.getByTestId('wizard-status').textContent).toBe('存在空白或纯插图文件')
    expect(screen.getByTestId('wizard-readiness').textContent).toBe('需确认空白文件不入包后才能建包')

    const checkbox = screen.getByTestId('wizard-blank-confirm').querySelector('input')!
    fireEvent.click(checkbox)
    fireEvent.click(screen.getByRole('button', { name: '添加环节' }))
    fireEvent.click(screen.getByRole('button', { name: '确认公共层审核' }))
    fireEvent.click(screen.getByRole('button', { name: '删除阅读剧本' }))

    await waitFor(() => {
      expect(commands).toContainEqual({
        command: 'wizard.edit',
        payload: { operation: 'blank-confirm', row: 0, column: 0, cell: 0, value: 'true' },
      })
      expect(commands).toContainEqual({ command: 'wizard.add-step', payload: {} })
      expect(commands).toContainEqual({ command: 'wizard.confirm-public', payload: {} })
      expect(commands).toContainEqual({
        command: 'wizard.edit',
        payload: { operation: 'flow-delete', row: 0, column: 0, cell: 0, value: '' },
      })
    })
  })

  it('向导内点击平板扫码正常弹出二维码弹窗', () => {
    const snapshot = makeSnapshot('Folder')
    snapshot.tablet = {
      running: true,
      summary: '已加入 0 / 6',
      status: '已开启',
      error: null,
      localUrl: 'http://127.0.0.1:5188/',
      joinedRoles: [],
      addresses: ['http://192.168.1.101:5188/'],
      selectedAddress: 'http://192.168.1.101:5188/',
      qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    }
    const { adapter } = createMockAdapter(snapshot)
    render(<ProductionShell adapter={adapter} />)

    fireEvent.click(screen.getByRole('button', { name: '连接平板' }))
    expect(screen.getByRole('dialog', { name: '平板扫码连接' })).toBeTruthy()
  })

  it('向导顶栏导航、窗口控制、Step 4 上一步、IME 回车防误提与菜单 Esc 关闭均生效', async () => {
    const snapshot = makeSnapshot('Flow')
    snapshot.wizard!.flow = [
      {
        title: '阅读剧本', kind: '阅读', hint: '', editable: true,
        options: [{ value: 'Read', label: '阅读' }, { value: 'Discuss', label: '讨论' }],
      },
    ]
    const { adapter, commands } = createMockAdapter(snapshot)
    render(<ProductionShell adapter={adapter} />)

    const titleInput = screen.getByLabelText('环节1标题') as HTMLInputElement
    titleInput.focus()
    fireEvent.change(titleInput, { target: { value: 'zhangs' } })
    fireEvent.keyDown(titleInput, { key: 'Enter', isComposing: true })
    expect(commands.some(c => c.command === 'wizard.edit' && c.payload.operation === 'flow-title')).toBe(false)

    const evidenceTrigger = screen.getByRole('button', { name: /查看阅读剧本依据/ })
    fireEvent.click(evidenceTrigger)
    expect(screen.getByRole('dialog', { name: '核对依据页' })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '核对依据页' })).toBeNull()
    })
    expect(document.activeElement).toBe(evidenceTrigger)

    fireEvent.click(screen.getByRole('button', { name: '最小化' }))
    fireEvent.click(screen.getByRole('button', { name: '最大化或还原' }))
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    fireEvent.click(screen.getByRole('button', { name: '主持' }))

    await waitFor(() => {
      expect(commands).toContainEqual({ command: 'nav.host', payload: {} })
      expect(commands).toContainEqual({ command: 'window.minimize', payload: {} })
      expect(commands).toContainEqual({ command: 'window.maximize', payload: {} })
      expect(commands).toContainEqual({ command: 'window.close', payload: {} })
    })

    cleanup()

    const doneSnap = makeSnapshot('Done')
    doneSnap.wizard!.actions = doneSnap.wizard!.actions.map(a => a.command === 'wizard.back' ? { ...a, enabled: false } : a)
    doneSnap.wizard!.cards = [{
      name: '线索卡', requiresGrant: true, flipped: false, roles: ['（开局时选）', '一号位'],
      sheets: [{ name: '第 1 张卡版', rows: 2, columns: 2, mirrored: false, hasFace: true, cells: [{ label: '线索 01', present: true, recipient: '（开局时选）' }] }],
    }]
    const { adapter: doneAdapter } = createMockAdapter(doneSnap)
    render(<ProductionShell adapter={doneAdapter} />)

    const prevButton = screen.getByTestId('wizard-prev') as HTMLButtonElement
    expect(prevButton.disabled).toBe(true)
    fireEvent.click(screen.getByTestId('wizard-next'))
    expect((screen.getByTestId('wizard-prev') as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByTestId('wizard-prev'))
    expect(screen.getByTestId('p2-stage').id).toBe('p2s4')
  })

  it('PC 04：未选目录时展示一叠剧本纸张插画，支持拖拽触发选目录，选完目录后展示真实分组名称', async () => {
    const snapshot = makeSnapshot('Folder')
    const { adapter, commands } = createMockAdapter(snapshot)
    render(<ProductionShell adapter={adapter} />)

    const stack = screen.getByTestId('import-paper-stack')
    expect(stack.querySelectorAll('.pg0')).toHaveLength(9)
    expect(stack.querySelectorAll('.pg0[aria-hidden="true"]')).toHaveLength(9)

    const dropButton = screen.getByRole('button', { name: /选一个剧本文件夹/ })
    fireEvent.dragOver(dropButton)
    expect(dropButton.className).toContain('is-dragover')
    fireEvent.drop(dropButton)
    await waitFor(() => {
      expect(commands.some(request => request.command === 'wizard.choose-folder')).toBe(true)
    })
    expect(dropButton.className).not.toContain('is-dragover')

    cleanup()
    const pickedSnap = makeSnapshot('Folder')
    pickedSnap.wizard!.folderSelected = true
    pickedSnap.wizard!.title = '深埋剧本'
    pickedSnap.wizard!.groups = [
      { name: '角色本甲.pdf', pageCount: 8, kind: 'Role' },
      { name: '线索卡一.pdf', pageCount: 6, kind: 'Material' },
    ]
    const { adapter: pickedAdapter } = createMockAdapter(pickedSnap)
    render(<ProductionShell adapter={pickedAdapter} />)

    expect(screen.getByTestId('import-file-name-1').textContent).toBe('角色本甲.pdf')
    expect(screen.getByTestId('import-file-name-2').textContent).toBe('线索卡一.pdf')
    expect(screen.getByTestId('import-paper-stack').querySelectorAll('.pg0')).toHaveLength(9)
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
