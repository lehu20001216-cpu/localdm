import { describe, expect, it } from 'vitest'
import { WebView2Adapter } from './webview2-adapter'
import type { PcEnvelope, PcPackageKey } from './webview2-adapter'
import type { PcShellSnapshot } from './pc-shell-contract'

const epoch = '11111111-1111-4111-8111-111111111111'
const key = (n: number): PcPackageKey => ({ packageId: 'sample' + n, packageVersion: '1', identity: 'hash' + n })
function setup() {
  const sent: PcEnvelope[] = []
  let receive: (data: unknown) => void = () => {}
  const adapter = new WebView2Adapter({
    send: message => sent.push(message),
    subscribe: cb => { receive = cb; return () => {} },
  }, { epoch, revision: 2 })
  const choose = (n: number) => adapter.command({ command: 'library.select', payload: key(n) })
  const ack = (request: PcEnvelope) => receive({
    version: 1, requestId: request.requestId, epoch, revision: request.revision,
    ok: true, data: { accepted: true, command: request.command },
  })
  const snapshot = (revision: number, n: number) => {
    const data: PcShellSnapshot = {
      page: 'library',
      session: { hasSession: false, sessionId: null, revision: 1, state: 'Prepared', label: '', title: '',
        phaseTitle: '', guidance: '', status: '', statusIsSuccess: true, phases: [], conditions: [],
        pendingMaterials: [], releasedMaterials: [], revealedText: null, restartWarning: null, actions: [] },
      host: { isBusy: false, isGenerating: false, isSpeaking: false, canSend: false, dictationAvailable: false,
        isListening: false, dictationHint: '', inputText: '', status: '', contextUsage: '', pendingCorrection: null, messages: [], actions: [] },
      setup: { modelId: '', voiceId: '', autoRead: false, lightTheme: false, zoom: 1, contextTokens: 32768, busy: false, discovering: false,
        status: '', models: [], voices: [], lastSelectedPackageId: key(n).packageId },
      wizard: null, tablet: null,
    }
    receive({ version: 1, kind: 'snapshot', epoch, revision, data })
  }
  return { adapter, sent, choose, ack, snapshot, receive }
}
describe('书架连续选书的版本时序', () => {
  it('冷启动接收导航完成的首个快照，不拿建页时的旧版本重复取状态', async () => {
    const { adapter, sent, snapshot } = setup()
    const first = adapter.readShellState().catch(() => null)
    try {
      snapshot(4, 1)
      expect(sent).toHaveLength(0)
      expect(await first).toEqual(adapter.getShellState())
    } finally {
      adapter.dispose()
      await first
    }
  })

  it('首次选书后必须等宿主发布新版本，再发最新的选书和该书原件请求', async () => {
    const { adapter, choose, sent, ack, snapshot } = setup()
    const first = choose(1)
    const old = choose(2).catch(() => null)
    const last = choose(3)
    const details = adapter.getIntroReview(key(3)).catch(() => null)
    try {
      expect(sent.map(m => m.command)).toEqual(['library.select'])
      ack(sent[0])
      await first
      expect(sent).toHaveLength(1)
      snapshot(5, 1)
      await old
      expect(sent[1]).toMatchObject({ command: 'library.select', revision: 5, payload: key(3) })
      ack(sent[1])
      await last
      expect(sent).toHaveLength(2)
      snapshot(8, 3)
      await Promise.resolve()
      expect(sent[2]).toMatchObject({ command: 'library.intro-review', revision: 8, payload: key(3) })
    } finally {
      adapter.dispose()
      await Promise.allSettled([first, old, last, details])
    }
  })
  it('切换代次后不重放排队的选书', async () => {
    const { adapter, choose, sent, ack, receive } = setup()
    const first = choose(1)
    const later = choose(2).catch(() => null)
    ack(sent[0])
    await first
    receive({ kind: 'context-rotated', version: 1, previousEpoch: epoch, epoch: '22222222-2222-4222-8222-222222222222', revision: 2 })
    adapter.dispose()
    await later
    expect(sent.map(m => m.payload)).toEqual([key(1)])
  })
})
