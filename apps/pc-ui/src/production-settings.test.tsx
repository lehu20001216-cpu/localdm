import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from './components/primitives/tooltip'
import { ProductionSettings } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'

afterEach(cleanup)

function createSnapshot(overrides?: Partial<PcShellSnapshot['setup']>): PcShellSnapshot {
  return {
    page: 'settings',
    session: {
      hasSession: false, sessionId: null, revision: 1, state: 'None', label: '',
      title: '测试剧目', phaseTitle: '', guidance: '', status: '', statusIsSuccess: true,
      phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [],
      revealedText: null, restartWarning: null, actions: [],
    },
    host: {
      isBusy: false, isGenerating: false, isSpeaking: false, canSend: false,
      dictationAvailable: true, isListening: false, dictationHint: '', inputText: '',
      status: '', contextUsage: '', pendingCorrection: null, messages: [], actions: [],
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
      status: '就绪',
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
      ...overrides,
    },
    wizard: null,
    tablet: null,
  }
}

describe('生产设置页语音听写设置', () => {
  it('展示听写设置并在交互与保存时发出正确 IPC 命令', () => {
    const sent: PcActionRequest[] = []
    const run = vi.fn(async (req: PcActionRequest) => {
      sent.push(req)
      return true
    })

    const { rerender } = render(
      <TooltipProvider>
        <ProductionSettings state={createSnapshot()} run={run} />
      </TooltipProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '手动按住/开关' }))
    fireEvent.change(screen.getByLabelText('停顿分段阈值（毫秒）'), { target: { value: '1250' } })
    fireEvent.click(screen.getByRole('button', { name: '刷新' }))
    fireEvent.click(screen.getByRole('button', { name: '测试麦克风' }))

    expect(sent).toContainEqual({ command: 'settings.refresh-microphones', payload: {} })
    expect(sent).toContainEqual({ command: 'settings.toggle-mic-test', payload: { device: '系统默认' } })

    rerender(
      <TooltipProvider>
        <ProductionSettings state={createSnapshot({ micTesting: true, micLevel: 64.4 })} run={run} />
      </TooltipProvider>
    )
    expect(screen.getByRole('button', { name: '停止测试' })).toBeTruthy()
    expect(screen.getByRole('progressbar', { name: '麦克风电平' }).getAttribute('aria-valuenow')).toBe('64')

    fireEvent.click(screen.getByRole('button', { name: '保存设置' }))
    const saveReq = sent.find(r => r.command === 'settings.save')
    expect(saveReq).toBeDefined()
    if (saveReq && saveReq.command === 'settings.save') {
      expect(saveReq.payload.dictationMode).toBe('PushToTalk')
      expect(saveReq.payload.dictationVadSilenceMs).toBe(1250)
      expect(saveReq.payload.dictationDevice).toBe('系统默认')
    }
  })

  it('阈值超范围时禁用保存且不提交', () => {
    const run = vi.fn(async () => true)
    render(
      <TooltipProvider>
        <ProductionSettings state={createSnapshot()} run={run} />
      </TooltipProvider>
    )

    fireEvent.change(screen.getByLabelText('停顿分段阈值（毫秒）'), { target: { value: '200' } })
    const saveBtn = screen.getByRole('button', { name: '保存设置' }) as HTMLButtonElement
    expect(saveBtn.disabled).toBe(true)
  })
})
