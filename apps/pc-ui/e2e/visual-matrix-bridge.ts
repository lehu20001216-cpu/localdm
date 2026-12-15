import type { Page } from '@playwright/test'
import type { PcSessionState, PcShellSnapshot } from '../src/pc-shell-contract'
import type { PcEnvelope, PcLibraryRow } from '../src/webview2-adapter'

type Start = 'library' | 'settings' | 'wizard' | 'host' | 'prep' | 'truth' | 'recap' | 'send'
type Presentation = {
  start: Start
  day: boolean
  truthBody?: string
  cover?: Pick<PcLibraryRow, 'coverUrl' | 'accentColor'> & Pick<PcSessionState, 'publicCoverHash' | 'paletteOverrides'>
}

// 只模拟宿主收发。应用仍走生产校验、布局、选区和导航；固定数据不读本机剧本。
export async function installMatrixBridge(page: Page, sample: Presentation) {
  await page.addInitScript(({ start, day, cover, truthBody }: Presentation) => {
    const epoch = '66666666-6666-4666-8666-666666666666'
    const revision = 1
    const titles = ['晨光', '远山', '夏日来信', '拾光小记', '寻声', '晴窗', '秋色']
    const library: PcLibraryRow[] = titles.map((title, i) => ({
      key: { packageId: 'sample-' + i, packageVersion: '1', identity: 'fixture-' + i },
      title, playerCount: 6, canStart: true,
      ...(i === 0 && cover?.coverUrl ? { coverUrl: cover.coverUrl, accentColor: cover.accentColor ?? null } : {}),
    }))
    const phases = Array.from({ length: 28 }, (_, i) => ({
      number: i + 1, title: i === 1 ? '开场说明' : '环节 ' + (i + 1), isPast: i < 1, isCurrent: i === 1,
      status: i < 1 ? '已完成' : i === 1 ? '进行中' : '未开始',
    }))
    const roles = ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位']
    const joinedRoles = roles.slice(0, 4)
    const active = ['host', 'send', 'prep', 'truth', 'recap'].includes(start)
    const prepared = start === 'prep'
    const revealed = start === 'truth' || start === 'recap'
    const action = (command: string, label: string) => ({ command, label, enabled: true })
    const state: PcShellSnapshot = {
      page: start === 'library' || start === 'settings' || start === 'wizard' ? start : 'host',
      session: {
        hasSession: active, sessionId: active ? 'session-test' : null,
        revision, state: prepared ? 'Prepared' : start === 'recap' ? 'Completed' : revealed ? 'Revealed' : active ? 'Playing' : 'Empty',
        phaseElapsedSeconds: prepared ? 0 : 760, label: prepared ? '0:00' : '12:40', title: titles[0], phaseTitle: revealed ? '真相' : phases[1].title,
        guidance: '准备好后，继续下一环。', status: '', statusIsSuccess: true, phases,
        conditions: [], pendingMaterials: [], releasedMaterials: [],
        revealedText: revealed ? (truthBody ?? '现在翻到最后一页。\n本局已经结束。') : null,
        restartWarning: null, roleIds: roles,
        ...(start === 'send' ? { privateClueCards: Array.from({ length: 6 }, (_, i) => ({
          cardId: 'example-' + i, label: '卡片 ' + (i + 1), groupName: '第一组',
        })) } : {}),
        actions: prepared ? [action('session.start', '开始这一局')] : [action('session.advance', '进入第三环'), action('session.pause-resume', '暂停本局')],
        ...(active && cover?.publicCoverHash ? { publicCoverHash: cover.publicCoverHash } : {}),
        ...(active && cover?.paletteOverrides ? { paletteOverrides: cover.paletteOverrides } : {}),
      },
      host: {
        isBusy: false, isGenerating: false, isSpeaking: false, canSend: true,
        dictationAvailable: true, isListening: false, dictationHint: '', inputText: '',
        status: '就绪', contextUsage: '上下文 18%', pendingCorrection: null,
        messages: active && !prepared ? [
          '欢迎各位入座。', '现在可以开始了吗？',
          '请大家先看看自己面前的材料。读完以后，想一想有什么问题要问在座的朋友。',
        ].map((text, i) => ({ id: 'm' + i, author: i === 1 ? '玩家' : 'DM', text, speechState: 'Done', speechNote: '', canReplay: i === 2 })) : [],
        actions: [action('host.request-hint', '要一条提示')],
      },
      setup: {
        modelId: 'gpt-6.2-sol', voiceId: 'sample', autoRead: false,
        lightTheme: day, zoom: 1, contextTokens: 32768, busy: false, discovering: false, status: '已保存',
        models: [{ id: 'gpt-6.2-sol', provider: 'OpenAI', label: 'GPT 6.2 Sol', availability: 'Available' }],
        voices: [{ id: 'sample', label: '自然男声' }], feedback: false,
        mineruExecutable: '', ocrPythonPath: '', hostPrompt: '', flowPrompt: '', canExportLogs: false,
        micTesting: false, micLevel: 0,
        dictationAvailable: true, chatWidth: 'Standard', dictationMode: 'Vad',
        dictationVadSilenceMs: 700, dictationDevice: '系统默认', microphones: ['系统默认'],
      },
      wizard: start === 'wizard' ? {
        step: 'Folder', label: '选择文件夹', folderSelected: false, title: '', playerCount: 0,
        status: '选择保存剧本的文件夹', progress: '', readiness: '', busy: false, groups: [], flow: [],
        actions: [action('wizard.choose-folder', '选择文件夹'), action('wizard.cancel', '取消')],
      } : null,
      tablet: {
        running: true, summary: '已加入 4 / 6', status: '已开', error: null, localUrl: 'http://127.0.0.1:5188',
        addresses: ['http://127.0.0.1:5188'], selectedAddress: 'http://127.0.0.1:5188',
        joinedRoles, grantStatus: '', adminCount: 1, roles: roles.map((label, i) => ({ label, admin: !i, cards: [] })),
        seats: roles.map((name, i) => ({
          name, roleId: name, image: null, joined: i < 4, holding: false,
          device: i < 4 ? '平板' + (i + 1) : null, admin: !i, online: i < 4,
        })),
      },
    }
    const listeners = new Set<(event: MessageEvent) => void>()
    const reply = (req: PcEnvelope) => {
      const row = library.find(x => x.key.packageId === (req.payload as { packageId?: string }).packageId) ?? library[0]
      const { key, title, playerCount, canStart } = row
      if (req.command === 'state.get') return state
      if (req.command === 'nav.settings') state.page = 'settings'
      if (req.command === 'nav.host') state.page = 'host'
      if (req.command === 'library.list') return library
      if (req.command === 'library.preview') return {
        key, title, playerCount, canStart, materialCount: 18, synopsis: '这是公开简介。',
        roles: roles.map(name => ({ name, description: '公开介绍' })), phases: phases.map(({ title }) => ({ title })),
      }
      if (req.command === 'library.intro-review') return {
        key, synopsisText: '这是公开简介。', synopsisStatus: 'confirmed', synopsisSources: [],
        roles: roles.map(displayName => ({ roleId: displayName, displayName, description: '公开介绍', status: 'confirmed', imageUrl: null, sources: [] })),
      }
      return { accepted: true, command: req.command }
    }
    Object.defineProperties(window, {
      __paletaleMode: { value: 'shell' },
      __paletaleContext: { value: Object.freeze({ epoch, revision }) },
      chrome: { value: { webview: {
        addEventListener: (_: string, fn: (event: MessageEvent) => void) => listeners.add(fn),
        removeEventListener: (_: string, fn: (event: MessageEvent) => void) => listeners.delete(fn),
        postMessage(req: PcEnvelope) {
          queueMicrotask(() => {
            const event = new MessageEvent('message', { data: {
              version: 1, requestId: req.requestId, epoch, revision, ok: true, data: structuredClone(reply(req)),
            } })
            listeners.forEach(fn => fn(event))
          })
        },
      } } },
    })
  }, sample)
}
