import '@testing-library/jest-dom/vitest'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ProductionShell } from './ProductionShell'
import type { PcActionRequest, PcShellSnapshot } from './pc-shell-contract'
import type { WebView2Adapter } from './webview2-adapter'

afterEach(cleanup)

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
  it('显示匿名人数、待发材料，并在收齐后让 DM 播报', () => {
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

    const sent = renderHost(snapshot)

    expect(screen.getByText('秘密抉择')).toBeVisible()
    expect(screen.getByRole('group', { name: '秘密抉择，已提交 2 / 2 人' })).toBeVisible()
    expect(screen.getAllByTestId('submission-dot').filter(el => el.classList.contains('on'))).toHaveLength(2)
    expect(screen.getByText('达成后可发：M1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '揭晓' }))
    expect(sent).toContainEqual({
      command: 'session.reveal-submission',
      payload: { submissionId: 'secret-choice' },
    })

    cleanup()
    snapshot.session.submissionProgress = [{
      submissionId: 'secret-choice', title: '秘密抉择', submittedCount: 1, requiredCount: 2,
      allCollected: false, revealed: false, unlockMaterialIds: ['M1'],
    }]
    renderHost(snapshot)
    expect(screen.getByRole('group', { name: '秘密抉择，已提交 1 / 2 人' })).toBeVisible()
    expect(screen.getAllByTestId('submission-dot').filter(el => el.classList.contains('on'))).toHaveLength(1)
    expect(screen.queryByRole('button', { name: '揭晓' })).toBeNull()
  })
})
