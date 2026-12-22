import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(() => {
  vi.useRealTimers()
  cleanup()
})

function renderHost(snapshot: PcShellSnapshot) {
  const sent: PcActionRequest[] = []
  const adapter = {
    getShellState: () => snapshot,
    subscribeShell: () => () => {},
    readShellState: async () => snapshot,
    dispose: () => {},
    command: vi.fn(async (request: PcActionRequest) => {
      sent.push(request)
      return { accepted: true, command: request.command }
    }),
  } as unknown as WebView2Adapter
  render(<ProductionShell adapter={adapter} />)
  return sent
}

describe('主持台私密提交进度', () => {
  it('显示匿名人数，不提示发材料，收齐后让主持播报', () => {
    const snapshot: PcShellSnapshot = {
      page: 'host',
      session: {
        hasSession: true, sessionId: 'session-1', revision: 1, state: 'Playing', label: '进行中',
        title: '合成剧本', phaseTitle: '讨论', guidance: '', status: '', statusIsSuccess: true,
        phases: [], conditions: [], pendingMaterials: [], releasedMaterials: [], revealedText: null,
        restartWarning: null, actions: [],
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: false, canSend: true, dictationAvailable: false,
        isListening: false, dictationHint: '', inputText: '', status: '就绪', contextUsage: '',
        pendingCorrection: null, messages: [], actions: [],
      },
      setup: {
        modelId: 'claude/sonnet-5.5', voiceId: '', autoRead: false, lightTheme: false, zoom: 1,
        contextTokens: 32768, busy: false, discovering: false, status: '', models: [], voices: [],
      },
      wizard: null,
      tablet: null,
    }
    snapshot.session.submissionProgress = [{
      submissionId: 'secret-choice', title: '秘密抉择', submittedCount: 2, requiredCount: 2,
      allCollected: true, revealed: false, unlockMaterialIds: ['M1'],
    }]

    const openSubmissions = () => {
      fireEvent.click(screen.getByRole('button', { name: '更多主持操作' }))
      fireEvent.click(screen.getByRole('button', { name: '私密提交' }))
    }

    const sent = renderHost(snapshot)
    openSubmissions()

    const scene1 = screen.getByRole('region', { name: '收私密答案' })
    expect(scene1).toHaveTextContent('都写好了')
    expect(screen.queryByText(/达成后可发/)).toBeNull()
    vi.useFakeTimers()
    const revealBtn = screen.getByRole('button', { name: /按住揭晓/ })
    fireEvent.pointerDown(revealBtn, { button: 0, pointerId: 1 })
    act(() => { vi.advanceTimersByTime(950) })
    fireEvent.pointerUp(revealBtn, { pointerId: 1 })
    vi.useRealTimers()
    expect(sent).toContainEqual({
      command: 'session.reveal-submission',
      payload: { submissionId: 'secret-choice' },
    })

    cleanup()
    snapshot.session.submissionProgress = [{
      submissionId: 'secret-choice', title: '秘密抉择', submittedCount: 1, requiredCount: 2,
      allCollected: false, revealed: false, unlockMaterialIds: ['M1'],
      choiceResults: [{ label: '未公开选项', count: 1 }],
      textAnswers: [{ roleIndex: 7, answer: '未公开自由回答' }],
      passcodes: [{ roleIndex: 7, code: '5943' }],
    }]
    renderHost(snapshot)
    openSubmissions()
    expect(screen.getByRole('region', { name: '收私密答案' })).toHaveTextContent('秘密抉择，还差一位')
    expect(screen.queryByRole('button', { name: /按住揭晓/ })).toBeNull()
    // 不能只用透明度隐藏：早到的结果不能出现在正文、读屏树或键盘顺序。
    expect(document.body).not.toHaveTextContent(/未公开选项|未公开自由回答|5943/)
    cleanup()
    snapshot.session.submissionProgress[0].allCollected = true
    snapshot.session.submissionProgress[0].submittedCount = 2
    renderHost(snapshot)
    openSubmissions()
    expect(screen.getByRole('button', { name: /按住揭晓/ })).toBeEnabled()
    expect(document.body).not.toHaveTextContent(/未公开选项|未公开自由回答|5943/)
    cleanup()
    snapshot.session.submissionProgress[0].revealed = true
    renderHost(snapshot)
    openSubmissions()
    expect(screen.getByRole('region', { name: '收私密答案' })).toHaveTextContent('两个人写了')
    expect(screen.queryByRole('button', { name: /按住揭晓/ })).toBeNull()
    expect(screen.getByText('未公开选项')).toBeVisible()
    expect(screen.getByText('未公开自由回答')).toBeVisible()
    expect(document.body).toHaveTextContent('5943')
    snapshot.session.submissionProgress[0].revealed = false
    snapshot.session.submissionProgress[0].allCollected = false
    cleanup()
    snapshot.session.submissionProgress[0].submittedCount = 8
    snapshot.session.submissionProgress[0].requiredCount = 12
    renderHost(snapshot)
    openSubmissions()
    expect(screen.getByRole('region', { name: '收私密答案' })).toHaveTextContent('秘密抉择，还差四位')
  })
})
