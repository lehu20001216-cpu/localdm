type HostAudio = { kind: string; label?: string; url?: string; durationSeconds?: number }
type HostMessage = { id: string; author: string; text: string; speechState: string; speechNote: string; canReplay: boolean; audio?: HostAudio }

export type PcParityFixtureArgs = { sourceDataUrl: string; qrCodeDataUrl: string }

export function installPcParityFixture({ sourceDataUrl, qrCodeDataUrl }: PcParityFixtureArgs) {
/**
 * 通过真实 AppState 快照与宿主命令把 PC 生产界面推到某个场景。
 * 只注入数据，不改变外观与交互（ROUND2 规则 1）。
 */
    const epoch = '11111111-1111-4111-8111-111111111111'
    let revision = 1
    const visualScene = new URLSearchParams(location.search).get('scene')
    const visualTheme = new URLSearchParams(location.search).get('theme')
    const visualMotion = new URLSearchParams(location.search).get('motion') === '1'

    const scriptOneKey = { packageId: 'script-01', packageVersion: '1.0', identity: 'h1' }
    let libraryRows = [
      { key: scriptOneKey, title: '示例剧目一', playerCount: 6, canStart: true },
      { key: { packageId: 'script-02', packageVersion: '1.0', identity: 'h2' }, title: '示例剧目二', playerCount: 5, canStart: true },
      { key: { packageId: 'script-03', packageVersion: '1.0', identity: 'h3' }, title: '示例剧目三', playerCount: 4, canStart: false },
      { key: { packageId: 'script-04', packageVersion: '1.0', identity: 'h4' }, title: '示例剧目四', playerCount: 6, canStart: true }
    ]

    const previews: Record<string, unknown> = {
      'script-01': {
        key: scriptOneKey,
        title: '示例剧目一',
        playerCount: 6,
        canStart: true,
        materialCount: 48,
        synopsis: '合成测试剧目简介：用于校验书架排版、字号阶梯与离线字体加载表现。',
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
        state: 'Playing',
        label: '1:12',
        title: '示例剧目一',
        phaseTitle: '第一轮搜证',
        guidance: '',
        status: '',
        statusIsSuccess: true,
        phases: [
          { number: 1, title: '阅读剧本', isCurrent: false, isPast: true, status: '已完成' },
          { number: 2, title: '开场', isCurrent: false, isPast: true, status: '已完成' },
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
        privateAudio: '',
        submissionProgress: [] as Array<{
          submissionId: string
          title: string
          submittedCount: number
          requiredCount: number
          allCollected: boolean
          revealed: boolean
          unlockMaterialIds: string[]
        }>,
        actions: [
          { command: 'session.advance', label: '进入 · 公开讨论', enabled: true },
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
        countdownStatus: '',
        pendingCorrection: null as string | null,
        messages: [
          { id: 'm1', author: 'DM', text: '好，阅读时间到。请大家把角色本翻到最后一页。', speechState: 'Done', speechNote: '', canReplay: false },
          { id: 'e1', author: '', text: '进入 第一轮搜证', speechState: 'None', speechNote: '', canReplay: false },
          { id: 'm2', author: 'DM', text: '第一轮搜证开始，可搜地点有五处，每人可以搜两处。', speechState: 'Done', speechNote: '朗读完', canReplay: true },
          { id: 'm3', author: '玩家', text: '我先搜地点甲和地点乙，可以吗？', speechState: 'None', speechNote: '', canReplay: false },
          { id: 'm4', author: 'DM', text: '可以。地点甲和地点乙已记在你名下，线索卡马上出现在你的平板上。下一位想去哪里？', speechState: 'Speaking', speechNote: '', canReplay: true }
        ] as HostMessage[],
        actions: [
          { command: 'host.request-hint', label: '要一条提示', enabled: true },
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
        canExportLogs: true,
        // 听写段字段与 app 宿主契约（pc-shell-contract 的 setupDictationFields）保持齐全：
        // 缺任一项时整份快照会被 isShellSnapshot 判非法而丢掉，界面就永远停在首帧
        // （p5s3 麦克风测试亮灯/熄灯曾经因此完全不出现）。
        dictationAvailable: true,
        dictationMode: 'Vad',
        dictationVadSilenceMs: 700,
        dictationDevice: '系统默认',
        microphones: ['系统默认', 'USB 桌面麦'],
        micTesting: false,
        micLevel: 0
      },
      wizard: {
        step: 'Groups',
        label: '分清材料',
        folderSelected: true,
        title: '示例剧目一',
        playerCount: 6,
        status: '每组材料归到一类，平板据此分发。',
        progress: '100%',
        readiness: '',
        busy: false,
        groups: [
          { name: '角色本 · 1-3号位.pdf', pageCount: 12, kind: 'Role', options: [{ value: 'Role', label: '角色本' }, { value: 'Handbook', label: '流程手册' }, { value: 'Clue', label: '线索卡' }] },
          { name: '角色本 · 4-6号位.pdf', pageCount: 12, kind: 'Role', options: [{ value: 'Role', label: '角色本' }, { value: 'Handbook', label: '流程手册' }, { value: 'Clue', label: '线索卡' }] },
          { name: '线索卡 · 第一轮.pdf', pageCount: 18, kind: 'Clue', options: [{ value: 'Role', label: '角色本' }, { value: 'Handbook', label: '流程手册' }, { value: 'Clue', label: '线索卡' }] },
          { name: '流程手册.pdf', pageCount: 8, kind: 'Handbook', options: [{ value: 'Role', label: '角色本' }, { value: 'Handbook', label: '流程手册' }, { value: 'Clue', label: '线索卡' }] }
        ],
        // 空数组在这里会被推断成 never[]，后面 p2s3 场景往里塞真实环节时类型对不上；
        // 显式给出元素形状，运行时不改变任何东西。
        flow: [] as Array<{ title: string; kind: string; hint: string; editable: boolean; conditions: string; conditionsRemoved: boolean; canDelete: boolean; options: Array<{ value: string; label: string }>; materials: Array<{ label: string; checked: boolean }> }>,
        layers: [] as Array<{ label: string; count: number }>,
        draftPages: [] as Array<{ label: string; checked: boolean }>,
        cards: [] as Array<{
          name: string
          requiresGrant: boolean
          flipped: boolean
          roles: string[]
          sheets: Array<{
            name: string
            rows: number
            columns: number
            mirrored: boolean
            hasFace: boolean
            cells: Array<{ label: string; present: boolean; recipient: string }>
          }>
        }>,
        hasBlankFiles: false,
        blankFilesConfirmed: false,
        publicLayerReviewConfirmed: false,
        actions: [
          { command: 'wizard.choose-folder', label: '选择目录', enabled: false },
          { command: 'wizard.back', label: '上一步', enabled: false },
          { command: 'wizard.next', label: '下一步', enabled: true },
          { command: 'wizard.cancel', label: '取消导入', enabled: true },
          { command: 'wizard.save-cards', label: '保存额外材料', enabled: false },
          { command: 'wizard.finish', label: '打开已导入剧本', enabled: false }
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

    state.setup.lightTheme = visualTheme === 'day'
    if (visualScene === 'sB' || visualScene === 'sC' || visualScene === 'sD' || visualScene === 'sE' || visualScene === 'sJ') state.page = 'host'
    // 主持台场景（p3/p4）全部直接落在主持页，驱动再去点具体控件
    if (/^p[34]s\d$/.test(visualScene ?? '')) state.page = 'host'
    // 设计稿 p4s1–p4s7 的顶栏都带「平板扫码」胶囊（`all.src.html` L5641–L5941 的 `data-top`），
    // 而 app 只在有二维码时才渲染它；fixture 默认不给二维码，于是整条右侧胶囊群整体右移 ~92px。
    if (/^(p3|p4|p5)s\d|s[ABCDIJ]$/.test(visualScene ?? '')) Object.assign(state.tablet, { qrCodeDataUrl })
    if (visualScene === 'sI') {
      state.page = 'wizard'
      state.wizard.readiness = '还有 1 组没归类'
      state.wizard.step = 'Extracting'
      state.wizard.label = '提取文本'
      state.wizard.progress = visualMotion ? '0%' : '100%'
      state.wizard.groups = [
        { name: '角色本', pageCount: 24, kind: 'Role', options: [{ value: 'Role', label: '角色本' }] },
        { name: '线索卡', pageCount: 12, kind: 'Clue', options: [{ value: 'Clue', label: '线索卡' }] },
        { name: '流程手册', pageCount: 8, kind: 'Handbook', options: [{ value: 'Handbook', label: '流程手册' }] },
        { name: '真相', pageCount: 4, kind: 'Truth', options: [{ value: 'Truth', label: '真相' }] }
      ]
    }
    if (visualScene === 'p1s2' || visualScene === 'p1s3' || visualScene === 'p1s4' || visualScene === 'p1s5') libraryRows = libraryRows.slice(0, 3)
    if (visualScene === 'sB') Object.assign(state.host, {
      isGenerating: false,
      isSpeaking: !visualMotion,
      currentSpeechSentenceText: '可以。地点甲和地点乙已记在你名下，线索卡马上出现在你的平板上。下一位想去哪里？',
      currentSpeechSentenceStart: 0
    })
    if (visualScene === 'sC') {
      state.host.isSpeaking = false
      state.host.isGenerating = false
      state.host.messages = []
      state.session.pendingMaterials = []
      state.session.releasedMaterials = []
      ;(state as { tablet: unknown }).tablet = null
      state.session.actions = [...state.session.actions.filter(a => a.command !== 'session.restart' && a.command !== 'session.release'), { command: 'session.revert', label: '退回上一环', enabled: true }]
      // 裁决（第五轮）：sC 停在「第一环 / 阅读剧本」。设计稿的退回是回到本局第一环，
      // 流程条保留完整 7 节（第三环按住 0.9 秒 → 弹窗画出「第一轮搜证 → 阅读剧本」）。
      // 前一、二环在设计稿 `rail(7|2)` 里是 `.done`（铜金色圆点）：isPast 必须为 true，
      // 否则退回后第一节要从「淡」变「铜金」，`border-*-color` 过渡方向与设计稿相反。
      state.session.phases = [
        { number: 1, title: '阅读剧本', isCurrent: false, isPast: true, status: '已完成' },
        { number: 2, title: '开场', isCurrent: false, isPast: true, status: '已完成' },
        { number: 3, title: '第一轮搜证', isCurrent: true, isPast: false, status: '进行中' },
        { number: 4, title: '公开讨论', isCurrent: false, isPast: false, status: '未开始' },
        { number: 5, title: '第二轮搜证', isCurrent: false, isPast: false, status: '未开始' },
        { number: 6, title: '投票', isCurrent: false, isPast: false, status: '未开始' },
        { number: 7, title: '揭秘', isCurrent: false, isPast: false, status: '未开始' }
      ]
      state.session.phaseTitle = '第一轮搜证'
      state.session.actions = state.session.actions.map(action => action.command === 'session.advance' ? { ...action, label: '进入 · 公开讨论' } : action)
    }
    if (visualScene === 'sD') {
      state.session.state = 'Prepared'
      state.session.label = ''
      state.session.phases = []
      const pairDevices = [
        { id: 'd1', label: '林夕的 iPad', roleName: '一号位', admin: false, online: true },
        { id: 'd2', label: '陈默的 iPad', roleName: '二号位', admin: false, online: true },
        { id: 'd3', label: '朵拉的 iPad', roleName: '三号位', admin: false, online: true },
        { id: 'd4', label: '阿木的 iPad', roleName: '四号位', admin: false, online: true },
        { id: 'd5', label: '小周的 iPad', roleName: '五号位', admin: false, online: true }
      ]
      state.tablet.joinedRoles = visualMotion ? [] : ['一号位', '二号位', '三号位', '四号位', '五号位']
      ;(state.tablet as { devices?: typeof pairDevices }).devices = visualMotion ? [] : pairDevices
      state.tablet.summary = visualMotion ? '已加入 0 / 6' : '已加入 5 / 6：一号位、二号位、三号位、四号位、五号位'
      state.session.actions = [...state.session.actions.filter(a => a.command !== 'session.pause-resume'), { command: 'session.start', label: '开始本局', enabled: !visualMotion }]
      Object.assign(state.tablet, { qrCodeDataUrl })
    }
    if (visualScene === 'sE') {
      state.host.isGenerating = false
      state.host.isSpeaking = false
      state.session.phaseTitle = '真相'
      state.session.label = '3:48'
      Object.assign(state.session, { revealedText: visualMotion ? null : '合成演示：请按证据顺序回顾\n已经公开的推理经过。' })
      if (visualMotion) state.session.actions = [...state.session.actions, { command: 'session.reveal', label: '揭示真相', enabled: true }]
      state.session.actions = [...state.session.actions, { command: 'session.complete', label: '结束本局', enabled: true }]
    }
    if (visualScene === 'sJ') {
      state.host.isSpeaking = false
      state.host.isGenerating = false
      state.session.label = '3:10'
      state.session.phaseTitle = '投票与指认'
      state.session.phases = state.session.phases.map((phase, index) => ({
        ...phase,
        isCurrent: index === 5,
        isPast: index < 5,
        status: index < 5 ? '已完成' : index === 5 ? '进行中' : '未开始'
      }))
      state.session.actions = [
        ...state.session.actions.map(action => action.command === 'session.advance' ? { ...action, label: '进入 · 揭秘' } : action),
        { command: 'session.vote', label: '提交投票汇总', enabled: true }
      ]
    }
    if (visualScene?.startsWith('p1s')) {
      state.page = 'library'
      Object.assign(state.session, { hasSession: false, title: '', label: '', phaseTitle: '' })
    }
    if (visualScene === 'p1s1') {
      libraryRows = []
      sessionStorage.setItem('paletale-pc-library-count', '0')
    }

    // ---- 第五组：只注入数据，把量具推到设计稿这几个场景的终态 ----
    const seatNamesFive = ['一号位', '二号位', '三号位', '四号位', '六号位']
    const phaseTitles = ['阅读剧本', '开场', '第一轮搜证', '公开讨论', '第二轮搜证', '投票', '揭秘']
    const phasesAt = (currentIndex: number) => phaseTitles.map((title, index) => ({
      number: index + 1,
      title,
      isCurrent: index === currentIndex,
      isPast: index < currentIndex,
      status: index < currentIndex ? '已完成' : index === currentIndex ? '进行中' : '未开始'
    }))
    const seatedFive = () => {
      state.tablet.joinedRoles = [...seatNamesFive]
      state.tablet.summary = '已加入 5 / 6：' + seatNamesFive.join('、')
    }
    const enterPrep = () => {
      Object.assign(state.session, {
        hasSession: true,
        sessionId: 'sess-prep',
        state: 'Prepared',
        label: '0:00',
        title: '示例剧目一',
        phaseTitle: '阅读剧本',
        guidance: '',
        status: '',
        statusIsSuccess: true,
        phases: phasesAt(0),
        conditions: [],
        pendingMaterials: ['地点甲 · 3 张'],
        releasedMaterials: ['地点乙 · 2 张'],
        revealedText: null,
        restartWarning: null,
        actions: [{ command: 'session.start', label: '开始本局', enabled: true }]
      })
      seatedFive()
      emitSnapshot()
    }
    if (visualScene === 'p3s1') {
      // 设计稿终态：书已滑入 → 开局准备 → 已开局（底部 7 节点画出）
      state.page = 'host'
      if (visualMotion) {
        Object.assign(state.session, {
          hasSession: false,
          sessionId: 'sess-prep',
          state: 'Prepared',
          label: '0:00',
          title: '示例剧目一',
          phaseTitle: '阅读剧本',
          phases: phasesAt(0),
          pendingMaterials: [],
          releasedMaterials: [],
          actions: []
        })
        seatedFive()
      } else {
        Object.assign(state.session, {
          hasSession: true,
          sessionId: 'sess-1',
          state: 'Running',
          label: '0:00',
          title: '示例剧目一',
          phaseTitle: '阅读剧本',
          phases: phasesAt(0),
          pendingMaterials: [],
          releasedMaterials: [],
          actions: [
            { command: 'session.advance', label: '进入 · 开场', enabled: true },
            { command: 'session.pause-resume', label: '暂停', enabled: true }
          ]
        })
        seatedFive()
      }
      state.host.isSpeaking = false
      state.host.isGenerating = false
    }
    if (visualScene === 'p3s2') {
      state.host.isSpeaking = false
      state.host.isGenerating = false
      // 设计稿终态：倒计时归零（阅读时间到），右侧换成阅本页码条
      state.page = 'host'
      Object.assign(state.session, {
        hasSession: true,
        sessionId: 'sess-1',
        state: 'Running',
        label: visualMotion ? '2:35' : '0:00',
        title: '示例剧目一',
        phaseTitle: '阅读剧本',
        phases: phasesAt(0),
        pendingMaterials: [],
        releasedMaterials: ['开场角色本'],
        actions: [
          { command: 'session.advance', label: '进入 · 第一轮搜证', enabled: true },
          { command: 'session.release', label: '发下一组材料', enabled: true },
          { command: 'session.pause-resume', label: '暂停', enabled: true }
        ]
      })
      state.host.countdownStatus = visualMotion ? '倒计时 02:35' : '倒计时结束。'
      seatedFive()
    }
    if (visualScene === 'p4s1') {
      // 设计稿 #p4s1 麦克风按钮为「开始听写」、字幕与声纹均为静止态，不在播报态。
      state.host.isGenerating = false
      state.host.isSpeaking = false
      // 设计稿顶栏这一幕有「平板扫码」胶囊（状态栏 data-top），fixture 默认不给二维码就不显示。
      Object.assign(state.tablet, { qrCodeDataUrl })
    }
    if (visualScene === 'p4s3') {
      // 设计稿终态：整局已暂停，中央只有呼吸的暂停符、「已暂停」与金色「恢复本局」。
      state.host.isGenerating = false
      state.host.isSpeaking = false
      Object.assign(state.session, {
        hasSession: true,
        sessionId: 'sess-1',
        state: 'Paused',
        label: '1:12',
        title: '示例剧目一',
        phaseTitle: '第一轮搜证',
        phases: phasesAt(2),
        pendingMaterials: ['地点甲 · 3 张'],
        releasedMaterials: ['地点乙 · 2 张'],
        actions: [
          { command: 'session.advance', label: '进入 · 公开讨论', enabled: false },
          { command: 'session.release', label: '发地点甲的卡', enabled: false },
          { command: 'session.pause-resume', label: '恢复本局', enabled: true }
        ]
      })
      seatedFive()
    }
    if (visualScene === 'p4s4' || visualScene === 'p4s5') {
      Object.assign(state.session, {
        hasSession: true,
        sessionId: 'sess-1',
        state: 'Playing',
        label: '1:12',
        title: '示例剧目一',
        phaseTitle: '第一轮搜证',
        phases: phasesAt(2),
        pendingMaterials: ['地点甲 · 3 张'],
        releasedMaterials: ['地点乙 · 2 张'],
        actions: [
          { command: 'session.advance', label: '进入 · 公开讨论', enabled: true },
          ...(visualScene === 'p4s5' ? [{ command: 'session.release', label: '发地点甲的卡', enabled: true }] : []),
          { command: 'session.pause-resume', label: '暂停', enabled: true }
        ]
      })
      const p4Tablet = state.tablet as unknown as {
        floorQueue: string[]
        roles: Array<{ label: string; admin: boolean; cards: Array<{ label: string; granted: boolean }> }>
        devices: Array<{ id: string; label: string; roleName: string; admin: boolean; online: boolean }>
        adminCount: number
        grantStatus: string
      }
      p4Tablet.floorQueue = ['一号位', '二号位', '三号位', '四号位', '六号位']
      p4Tablet.roles = [
        { label: '一号位', admin: true, cards: [{ label: '专属卡', granted: true }] },
        { label: '二号位', admin: false, cards: [{ label: '专属卡', granted: false }] },
        { label: '三号位', admin: false, cards: [{ label: '专属卡', granted: true }] },
        { label: '四号位', admin: false, cards: [{ label: '专属卡', granted: false }] },
        { label: '六号位', admin: false, cards: [{ label: '专属卡', granted: false }] }
      ]
      p4Tablet.devices = [
        { id: 'd1', label: '林夕的 iPad', roleName: '一号位', admin: true, online: true },
        { id: 'd2', label: '陈默的 iPad', roleName: '二号位', admin: false, online: true },
        { id: 'd3', label: '朵拉的 iPad', roleName: '三号位', admin: false, online: true },
        { id: 'd4', label: '阿木的 iPad', roleName: '四号位', admin: false, online: true },
        { id: 'd5', label: '小周的 iPad', roleName: '六号位', admin: false, online: true }
      ]
      p4Tablet.adminCount = 1
      p4Tablet.grantStatus = ''
      if (visualScene === 'p4s4' && !visualMotion) {
        p4Tablet.floorQueue = ['三号位', '二号位', '一号位', '四号位', '六号位']
        const role = p4Tablet.roles.find(item => item.label === '二号位')
        if (role?.cards[0]) role.cards[0].granted = true
      }
      state.host.isGenerating = false
      state.host.isSpeaking = false
      state.host.messages = state.host.messages.map(m => m.speechState === 'Speaking' ? { ...m, speechState: 'Done' } : m)
      seatedFive()
    }
    if (visualScene === 'p4s6') {
      // 设计稿终态为收齐并揭晓；动效档从 0 开始，由快照推进真实提交数。
      const privateResults = {
        choiceResults: [{ label: '查书房', count: 1 }, { label: '查走廊', count: 1 }],
        passcodes: [
          { roleIndex: 0, code: '0419' }, { roleIndex: 1, code: '7283' }, { roleIndex: 2, code: '1506' },
          { roleIndex: 3, code: '8842' }, { roleIndex: 4, code: '3917' }, { roleIndex: 5, code: '6054' }
        ]
      }
      const choiceCount = visualMotion ? 0 : 2
      const codeCount = visualMotion ? 0 : 6
      Object.assign(state.session, {
        hasSession: true,
        sessionId: 'sess-1',
        state: 'Playing',
        label: '1:12',
        title: '示例剧目一',
        phaseTitle: '第一轮搜证',
        phases: phasesAt(2),
        pendingMaterials: [],
        releasedMaterials: [],
        revealedText: null,
        restartWarning: null,
        submissionProgress: [
          { submissionId: 'secret-choice', title: '秘密抉择', submittedCount: choiceCount, requiredCount: 2, allCollected: choiceCount === 2, revealed: !visualMotion, unlockMaterialIds: ['真相卷宗'], ...(!visualMotion ? { choiceResults: privateResults.choiceResults } : {}) },
          { submissionId: 'code', title: '暗号', submittedCount: codeCount, requiredCount: 6, allCollected: codeCount === 6, revealed: !visualMotion, unlockMaterialIds: [], ...(!visualMotion ? { passcodes: privateResults.passcodes } : {}) }
        ],
        actions: [
          { command: 'session.advance', label: '进入 · 公开讨论', enabled: true },
          { command: 'session.release', label: '发地点甲的卡', enabled: true },
          { command: 'session.pause-resume', label: '暂停', enabled: true }
        ]
      })
      state.host.isGenerating = false
      state.host.isSpeaking = false
      state.host.isBusy = false
      state.host.canSend = true
      state.host.messages = state.host.messages.map(m => m.speechState === 'Speaking' ? { ...m, speechState: 'Done' } : m)
      seatedFive()
    }
    if (visualScene === 'p4s7') {
      // 动效档用宿主快照逐条送达，随后由平板收听回执逐条推进。
      const privateAudio = visualMotion
        ? '只给一号位的录音：待发送 · 已听完 0/1；只给三号位的录音：待发送 · 已听完 0/1；只给五号位的录音：待发送 · 已听完 0/1'
        : '只给一号位的录音：已送达 · 已听完 1/1；只给三号位的录音：已送达 · 已听完 1/1；只给五号位的录音：已送达 · 已听完 0/1'
      Object.assign(state.session, {
        hasSession: true,
        sessionId: 'sess-1',
        state: 'Playing',
        label: '1:12',
        title: '示例剧目一',
        phaseTitle: '第一轮搜证',
        phases: phasesAt(2),
        pendingMaterials: ['地点甲 · 3 张'],
        releasedMaterials: ['地点乙 · 2 张'],
        revealedText: null,
        restartWarning: null,
        privateAudio,
        actions: [
          { command: 'session.advance', label: '进入 · 公开讨论', enabled: true },
          { command: 'session.release', label: '发地点甲的卡', enabled: true },
          { command: 'session.pause-resume', label: '暂停', enabled: true },
          ...(visualMotion ? [{ command: 'session.dispatch-private-audio', label: '分发私密音频', enabled: true }] : [])
        ]
      })
      state.host.isGenerating = false
      state.host.isSpeaking = false
      state.host.isBusy = false
      state.host.canSend = true
      state.host.messages = state.host.messages.map(m => m.speechState === 'Speaking' ? { ...m, speechState: 'Done' } : m)
      seatedFive()
    }
    if (visualScene === 'p3s5') {
      // 设计稿列出 4 个模型；思考档位 5 档由 host 支持列表决定
      state.setup.models = [
        { id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
        { id: 'claude/opus-4.6', provider: 'Claude CLI', label: 'Opus 4.6', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
        { id: 'openai/gpt-5.4', provider: 'OpenAI', label: 'GPT-5.4', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
        { id: 'google/gemini-3-pro', provider: 'Gemini', label: 'Gemini 3 Pro', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] }
      ]
    }
    if (visualScene === 'p3s6') {
      // 设计稿 #p3s6 的「更多主持操作」第三项是「静音背景音乐」开关：
      // app 只有宿主给了 currentBgmName + canToggleBgmMute 才渲染该项，所以 fixture 必须像真宿一样给出来。
      const hostForBgm = state.host as unknown as { currentBgmName?: string | null; canToggleBgmMute?: boolean; bgmMuted?: boolean; contextUsage?: string }
      hostForBgm.currentBgmName = '示例环境音'
      hostForBgm.canToggleBgmMute = true
      hostForBgm.bgmMuted = false
      hostForBgm.contextUsage = '84%'
    }
    if (visualScene === 'p5s2') {
      // 设计稿 #p5s2 的模型/音色下拉各 4 项（含「未选择」）；app 的列表来自 setup.models / setup.voices。
      state.setup.autoRead = false
      state.setup.models = [
        { id: 'claude/sonnet-5.5', provider: 'Claude CLI', label: 'Sonnet 5.5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high'] },
        { id: 'claude/opus-4.6', provider: 'Claude CLI', label: 'Opus 4.6', availability: 'Available', supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'] },
        { id: 'claude/haiku-4.5', provider: 'Claude CLI', label: 'Haiku 4.5', availability: 'Available', supportedReasoningEfforts: ['low', 'medium'] }
      ]
      state.setup.voices = [
        { id: 'zh-CN-XiaoxiaoNeural', label: '晓晓 · 温柔' },
        { id: 'zh-CN-YunxiNeural', label: '云希 · 沉稳' },
        { id: 'zh-CN-YunyangNeural', label: '云扬 · 旁白' }
      ]
    }
    if (visualScene === 'p5s4') {
      // 设计稿 #p5s4：两台在线平板（A 是管理员·一号位，B 是二号位）＋按角色分组的专属卡授权。
      Object.assign(state.tablet, {
        running: true,
        joinedRoles: ['一号位', '二号位'],
        summary: '已加入 2 / 6：一号位、二号位',
        adminCount: 1,
        grantStatus: '',
        devices: [
          { id: 'dev-a', label: '示例平板 A', roleName: '一号位', admin: true, online: true },
          { id: 'dev-b', label: '示例平板 B', roleName: '二号位', admin: false, online: true }
        ],
        roles: [
          { label: '一号位', admin: true, cards: [{ label: '合成卡 A', granted: true }, { label: '合成卡 B', granted: false }] },
          { label: '二号位', admin: false, cards: [{ label: '合成卡 C', granted: false }] }
        ]
      })
    }
    if (visualScene === 'p5s5') {
      // 设计稿 #p5s5：前 3 项与第 5 项正常（金点），第 4 项「听写」未就绪（橙红）。
      Object.assign(state.setup, {
        ocrPythonPath: 'python',
        mineruExecutable: 'mineru',
        dictationAvailable: false,
        dictationMode: 'Vad',
        dictationVadSilenceMs: 1200,
        dictationDevice: '',
        microphones: [],
        micTesting: false,
        micLevel: 0
      })
    }
    if (visualScene === 'p2s1') {
      // 设计稿 p2s1 从「还没选文件夹」开始，点下去才扫描出 4 组材料。
      state.wizard.playerCount = 5
      state.wizard.folderSelected = false
      state.wizard.groups = [
        { name: '角色本 · 全六位.pdf', pageCount: 24, kind: 'Role', options: [{ value: 'Role', label: '角色本' }, { value: 'Handbook', label: '流程手册' }, { value: 'Clue', label: '线索卡' }] },
        { name: '组织者手册.pdf', pageCount: 36, kind: 'Handbook', options: [{ value: 'Role', label: '角色本' }, { value: 'Handbook', label: '流程手册' }, { value: 'Clue', label: '线索卡' }] },
        { name: '线索卡 第一轮.pdf', pageCount: 18, kind: 'Clue', options: [{ value: 'Role', label: '角色本' }, { value: 'Handbook', label: '流程手册' }, { value: 'Clue', label: '线索卡' }] },
        { name: '未命名 07.pdf', pageCount: 2, kind: 'Handbook', options: [{ value: 'Role', label: '角色本' }, { value: 'Handbook', label: '流程手册' }, { value: 'Clue', label: '线索卡' }] }
      ]
    }
    if (visualScene === 'p2s2') {
      const groupOptions = [
        { value: 'Unknown', label: '未归类' },
        { value: 'Role', label: '角色本' },
        { value: 'Clue', label: '线索卡' },
        { value: 'Handbook', label: '流程手册' }
      ]
      state.wizard.groups = [
        { name: '未命名 07.pdf', pageCount: 2, kind: 'Unknown', options: groupOptions },
        { name: '角色本 · 1-3号位.pdf', pageCount: 12, kind: 'Role', options: groupOptions },
        { name: '角色本 · 4-6号位.pdf', pageCount: 12, kind: 'Role', options: groupOptions },
        { name: '线索卡 第一轮.pdf', pageCount: 18, kind: 'Clue', options: groupOptions },
        { name: '组织者手册.pdf', pageCount: 36, kind: 'Handbook', options: groupOptions }
      ]
    }
    if (visualScene === 'p2s3') {
      // 设计稿 p2s3：五个环节卡 + 起草依据页（第 1 页被引用）
      const flowTitleOptions = [{ value: '阅读', label: '阅读' }, { value: '陈述', label: '陈述' }, { value: '讨论', label: '讨论' }, { value: '搜证', label: '搜证' }, { value: '投票', label: '投票' }]
      const flowMaterials = (pages: number[], cited: number) => pages.map(page => ({ label: `组织者手册 · 第 ${page} 页`, checked: page === cited }))
      state.wizard.flow = [
        { title: '阅读剧本', kind: '阅读', hint: '', editable: true, conditions: '', conditionsRemoved: false, canDelete: true, options: flowTitleOptions, materials: flowMaterials([1, 2, 3], 1) },
        { title: '开场陈述', kind: '陈述', hint: '', editable: true, conditions: '', conditionsRemoved: false, canDelete: true, options: flowTitleOptions, materials: flowMaterials([1, 2, 3], 2) },
        { title: '集中讨论', kind: '讨论', hint: '', editable: true, conditions: '', conditionsRemoved: false, canDelete: true, options: flowTitleOptions, materials: flowMaterials([2, 3, 4], 4) },
        { title: '第一轮搜证', kind: '搜证', hint: '', editable: true, conditions: '', conditionsRemoved: false, canDelete: true, options: flowTitleOptions, materials: flowMaterials([1, 2, 3, 4, 5], 2) },
        { title: '投票揭秘', kind: '投票', hint: '', editable: true, conditions: '', conditionsRemoved: false, canDelete: true, options: flowTitleOptions, materials: flowMaterials([4, 5], 5) }
      ]
      state.wizard.draftPages = [
        { label: '组织者手册 · 第 1 页', checked: true },
        { label: '组织者手册 · 第 2 页', checked: false },
        { label: '组织者手册 · 第 3 页', checked: false }
      ]
    }
    if (visualScene === 'p2s4' || visualScene === 'p2s5') {
      // 设计稿 p2s4 从「2×2、未镜像」开始，再点成 3 行并翻到背面；p2s5 的卡片按角色领取。
      const assignScene = visualScene === 'p2s5'
      state.wizard.cards = [{
        name: '线索卡 第一轮', requiresGrant: assignScene, flipped: false, roles: assignScene ? ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位'] : [],
        sheets: [{ name: '第 1 张卡版', rows: 2, columns: 2, mirrored: false, hasFace: true, cells: assignScene ? [
          { label: '线索 01', present: true, recipient: '' }, { label: '线索 02', present: true, recipient: '' },
          { label: '线索 03', present: true, recipient: '三号位' }, { label: '线索 04', present: true, recipient: '四号位' },
          { label: '线索 05', present: true, recipient: '五号位' }, { label: '线索 06', present: true, recipient: '六号位' }
        ] : [
          { label: '线索 01', present: true, recipient: '' }, { label: '线索 02', present: true, recipient: '' },
          { label: '线索 03', present: true, recipient: '' }, { label: '线索 04', present: true, recipient: '' }
        ] }]
      }]
    }
    const setLastHostText = (text: string) => {
      const last = state.host.messages[state.host.messages.length - 1]
      if (last) last.text = text
      state.host.isSpeaking = false
      state.host.isGenerating = false
    }
    if (visualScene === 'p3s2') {
      state.host.isSpeaking = false
      state.host.isGenerating = false
      state.session.label = '1:12'
      state.session.actions = state.session.actions.map(action => action.command === 'session.advance' ? { ...action, label: '进入 第一轮搜证' } : action)
      state.host.messages = [
        { id: 'n1', author: 'DM', text: '请各位阅读各自角色本，记下关键时间与线索。', speechState: 'Done', speechNote: '', canReplay: false },
        { id: 'n2', author: '玩家', text: '我差不多读到末尾了，还有两页。', speechState: 'None', speechNote: '', canReplay: false },
        { id: 'n3', author: 'DM', text: '不急，先理清时间线，大家合上剧本后再开启搜证。', speechState: 'Done', speechNote: '', canReplay: true }
      ]
    }
    if (visualScene === 'p3s3') {
      state.host.isSpeaking = false
      state.host.isGenerating = false
      state.session.pendingMaterials = []
      state.session.releasedMaterials = []
      // 幕名只标在每幕第一环（app 按标题前缀分幕），28 环分 5 幕
      const catalogue = [
        '第一幕 · 开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息',
        '上篇 · 开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息',
        '下篇 · 开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息',
        '第三幕 · 开场介绍', '角色阅本', '搜证环节', '自由讨论', '集中推理', '幕间休息',
        '终幕 · 终幕开场', '终幕阅本', '投票指认', '真相复盘'
      ]
      state.session.phases = catalogue.map((title, index) => ({
        number: index + 1,
        title,
        isCurrent: index === 10,
        isPast: index < 10,
        status: index < 10 ? '已完成' : index === 10 ? '进行中' : '未开始'
      }))
      state.session.phaseTitle = '第一幕 · 集中推理'
      state.session.actions = state.session.actions.map(action => action.command === 'session.advance' ? { ...action, label: '进入 · 幕间休息' } : action)
      setLastHostText('可以。地点甲和地点乙已记在你名下，线索卡马上出现在你的平板上。')
    }
    if (visualScene === 'p3s4') {
      state.session.phases = [
        { number: 1, title: '阅读剧本', isCurrent: false, isPast: true, status: '已完成' },
        { number: 2, title: '开场', isCurrent: false, isPast: true, status: '已完成' },
        { number: 3, title: '第一轮搜证', isCurrent: true, isPast: false, status: '进行中' },
        { number: 4, title: '公开讨论', isCurrent: false, isPast: false, status: '未开始' },
        { number: 5, title: '第二轮搜证', isCurrent: false, isPast: false, status: '未开始' },
        { number: 6, title: '投票', isCurrent: false, isPast: false, status: '未开始' },
        { number: 7, title: '复盘', isCurrent: false, isPast: false, status: '未开始' }
      ]
      state.session.phaseTitle = '第一轮搜证'
      state.session.actions = state.session.actions.map(action => action.command === 'session.advance' ? { ...action, label: '进入 · 公开讨论' } : action)
      state.host.messages = [
        { id: 't1', author: 'DM', text: '阅读时间到，请把角色本翻到末页。', speechState: 'Done', speechNote: '', canReplay: false },
        { id: 't2', author: '', text: '进入 · 第一轮搜证', speechState: 'None', speechNote: '', canReplay: false },
        { id: 't3', author: 'DM', text: '第一轮搜证开始，可搜地点有五处，每人可以搜两处。', speechState: 'Done', speechNote: '', canReplay: false },
        { id: 't4', author: '玩家', text: '我先搜地点甲和地点乙，可以吗？', speechState: 'None', speechNote: '', canReplay: false },
        { id: 't5', author: 'DM', text: '可以。线索卡已发送到各位平板，接下来可以开始公开讨论。', speechState: 'Done', speechNote: '', canReplay: true }
      ]
      state.host.isSpeaking = false
      state.host.isGenerating = false
    }
    if (visualScene === 'p3s5' || visualScene === 'p3s6') {
      state.host.isSpeaking = false
      state.host.isGenerating = false
      const suffix = visualScene === 'p3s6' ? '下一位想去哪里？' : ''
      setLastHostText(`可以。地点甲和地点乙已记在你名下，线索卡马上出现在你的平板上。${suffix}`)
    }
    if (visualScene === 'p4s2') {
      // 设计稿 #p4s2 的本局记录：两句话 + 一条可播的语音胶囊 + 一条过期语音 + 一句收尾。
      // 语音用页内现生成的静音 wav（真 audio 元素才有时长刻度与播放光束）；过期那条故意指向 404。
      state.host.messages = [
        { id: 'log1', author: 'DM', text: '好，阅读时间到。请大家把角色本翻到最后一页。', speechState: 'Done', speechNote: '朗读完', canReplay: false },
        { id: 'logsep1', author: '', text: '第一轮搜证', speechState: 'None', speechNote: '', canReplay: false },
        {
          id: 'log2', author: 'DM', text: '第一轮搜证开始，可搜地点有五处，每人可以搜两处。',
          speechState: 'Done', speechNote: '朗读完', canReplay: false,
          audio: { kind: 'recording', label: '主持语音', url: '/e2e/voice.wav', durationSeconds: 3 }
        },
        {
          id: 'log3', author: '玩家', text: '我先搜地点甲和地点乙，可以吗？',
          speechState: 'None', speechNote: '', canReplay: false,
          audio: { kind: 'recording', label: '玩家原声', url: '/audio/recording/expired-voice.wav', durationSeconds: 13 }
        },
        { id: 'log4', author: 'DM', text: '可以。地点甲和地点乙已记在你的名下，线索卡马上出现在你的平板上。', speechState: 'Speaking', speechNote: '', canReplay: true }
      ]
      state.host.isSpeaking = false
    }
    if (visualScene === 'p5s6') {
      state.setup.hostPrompt = 'role: localdm_host\nsession: {{title}}\nphases: {{phases}}'
    }
    if (visualScene === 'p5s1') {
      // 三张网卡：Wi-Fi（推荐）/ 以太网（设计稿终态选中）/ 虚拟网卡（退暗）
      Object.assign(state.tablet, {
        running: true,
        addresses: ['http://192.168.1.20:5180', 'http://10.0.4.18:5180', 'http://198.18.0.1:5180'],
        selectedAddress: visualMotion ? 'http://192.168.1.20:5180' : 'http://10.0.4.18:5180',
        qrCodeDataUrl
      })
      seatedFive()
    }

    const introReviewFixture = {
      key: scriptOneKey,
      synopsisText: '合成公开简介，等待人工复核。已核对无误。',
      synopsisStatus: 'pending',
      // 设计稿 p1s5：公开资料 4 页、角色本 6 页、线索卡 6 页。
      synopsisSources: Array.from({ length: 4 }, (_, index) => ({ fileId: 'public-1', fileName: '演示公开材料.pdf', pageNumber: index + 1 })),
      clueSources: Array.from({ length: 6 }, (_, index) => ({ fileId: 'clue-1', fileName: '线索卡.pdf', pageNumber: index + 1 })),
      roles: Array.from({ length: 6 }, (_, index) => ({
        roleId: `role-${index + 1}`,
        displayName: ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位'][index],
        description: index === 0 ? '公开角色简介测试。性格沉稳，可先亮明身份。' : null,
        status: index === 0 ? 'pending' : 'missing',
        imageUrl: null,
        sources: [{ fileId: `role-${index + 1}`, fileName: `角色本 · ${'一二三四五六'[index]}号位.pdf`, pageNumber: index + 1 }]
      }))
    }
    const introReviews: Record<string, unknown> = {}
    if (visualScene === 'p1s3' || visualScene === 'p1s4' || visualScene === 'p1s5') introReviews['script-01'] = introReviewFixture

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
    // 真宿按步骤给不同的可用命令；动作列表跟着步骤走，界面按钮才会和设计稿一样可点。
    const syncWizardActions = () => {
      const step = state.wizard.step
      state.wizard.actions = [
        { command: 'wizard.choose-folder', label: '选择目录', enabled: step === 'Folder' },
        { command: 'wizard.back', label: '上一步', enabled: step !== 'Folder' },
        { command: 'wizard.next', label: '下一步', enabled: step !== 'Done' && !(step === 'Groups' && state.wizard.groups.some(g => g.kind === 'Unknown')) },
        { command: 'wizard.cancel', label: '取消导入', enabled: true },
        { command: 'wizard.save-cards', label: '保存额外材料', enabled: step === 'Done' },
        { command: 'wizard.finish', label: '打开已导入剧本', enabled: step === 'Done' }
      ]
    }
    syncWizardActions()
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
    Object.defineProperty(window, '__setCountdown', {
      value: (text: string) => {
        state.host.countdownStatus = text
        emitSnapshot()
      },
      writable: false
    })
    Object.defineProperty(window, '__enterPrep', { value: () => enterPrep(), writable: false })
    Object.defineProperty(window, '__p4s6StartDots', {
      value: () => {
        const submissionState = state.session as unknown as { submissionProgress: Array<Record<string, unknown>> }
        const increment = (submissionId: string, count: number) => {
          const item = submissionState.submissionProgress.find(row => row.submissionId === submissionId)
          if (!item) return
          item.submittedCount = count
          item.allCollected = count >= (item.requiredCount as number)
          emitSnapshot()
        }
        ;[100, 950].forEach((delay, index) => window.setTimeout(() => increment('secret-choice', index + 1), delay))
        for (let index = 0; index < 6; index++) {
          window.setTimeout(() => increment('code', index + 1), index * 330)
        }
      },
      writable: false
    })
    Object.defineProperty(window, '__p4s7MarkPlay', {
      value: (index: number) => {
        const audioState = state.session as unknown as { privateAudio: string }
        const segments = audioState.privateAudio.split('；')
        const segment = segments[index]
        if (!segment) return
        const label = segment.split('：')[0]
        segments[index] = `${label}：已送达 · 已听完 1/1`
        audioState.privateAudio = segments.join('；')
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
    Object.defineProperty(window, '__completeImport', {
      value: () => {
        libraryRows = [{ key: scriptOneKey, title: '示例剧目一', playerCount: 6, canStart: false }]
        Object.assign(state.setup, { lastSelectedPackageId: scriptOneKey.packageId })
        state.page = 'library'
        emitSnapshot()
      },
      writable: false
    })
    Object.defineProperty(window, '__joinNextSeat', {
      value: () => {
        const seatOrder = [
          { role: '一号位', label: '林夕的 iPad' },
          { role: '二号位', label: '陈默的 iPad' },
          { role: '四号位', label: '阿木的 iPad' },
          { role: '三号位', label: '朵拉的 iPad' },
          { role: '五号位', label: '小周的 iPad' },
          { role: '六号位', label: '小六的 iPad' }
        ]
        const nextSeat = seatOrder[state.tablet.joinedRoles.length]
        if (nextSeat && !state.tablet.joinedRoles.includes(nextSeat.role)) {
          state.tablet.joinedRoles = [...state.tablet.joinedRoles, nextSeat.role]
          const currentDevices = (state.tablet as { devices?: Array<{ id: string; label: string; roleName: string; admin: boolean; online: boolean }> }).devices ?? []
          ;(state.tablet as { devices?: Array<{ id: string; label: string; roleName: string; admin: boolean; online: boolean }> }).devices = [
            ...currentDevices,
            { id: `d-${state.tablet.joinedRoles.length}`, label: nextSeat.label, roleName: nextSeat.role, admin: false, online: true }
          ]
        }
        state.tablet.summary = `已加入 ${state.tablet.joinedRoles.length} / 6：${state.tablet.joinedRoles.join('、')}`
        emitSnapshot()
      },
      writable: false
    })
    Object.defineProperty(window, '__setPairReady', {
      value: () => {
        state.session.actions = state.session.actions.map(action => action.command === 'session.start' ? { ...action, enabled: true } : action)
        emitSnapshot()
      },
      writable: false
    })
    Object.defineProperty(window, '__startSpeech', {
      value: () => { state.host.isSpeaking = true; emitSnapshot() },
      writable: false
    })
    Object.defineProperty(window, '__setExtractProgress', {
      value: (percent: number) => {
        if (state.wizard) state.wizard.progress = `${percent}%`
        emitSnapshot()
      },
      writable: false
    })
    Object.defineProperty(window, '__startExtraction', {
      value: () => {
        let extracted = 0
        let timer = 0
        const tick = () => {
          extracted++
          if (state.wizard) state.wizard.progress = `${Math.round(extracted / 48 * 100)}%`
          emitSnapshot()
          if (extracted >= 48) {
            window.clearInterval(timer)
          }
        }
        window.setTimeout(() => { tick(); timer = window.setInterval(tick, 75) }, 600)
      },
      writable: false
    })
    Object.defineProperty(window, '__visualFixture', { value: { scene: visualScene, get libraryCount() { return libraryRows.length } }, writable: false })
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
            if (req.command === 'library.intro-review') {
              const key = req.payload as { packageId: string }
              reply(introReviews[key.packageId] ?? null)
              return
            }
            if (req.command === 'library.preview-source') {
              reply({ dataUrl: visualScene === 'p1s5' ? '' : sourceDataUrl })
              return
            }
            if (req.command === 'library.confirm-intro') {
              const input = req.payload as { package: { packageId: string }; kind: 'synopsis' | 'role'; roleId: string; text: string }
              const current = structuredClone(introReviews[input.package.packageId] ?? introReviewFixture) as typeof introReviewFixture
              const updated = input.kind === 'synopsis'
                ? { ...current, synopsisText: input.text, synopsisStatus: 'confirmed' }
                : { ...current, roles: current.roles.map(role => role.roleId === input.roleId ? { ...role, description: input.text, status: 'confirmed' } : role) }
              introReviews[input.package.packageId] = updated
              reply(updated)
              return
            }
            // 听写是真实交互（设计稿 p4s1/p4s3 的驱动就是「点麦克风」）：假后端要跟着回声，
            // 否则点下去状态不变，动效永远不会开始。
            if (req.command === 'voice.toggle') {
              // 宿主识别中会拒绝重复切换；失焦兜底可能与手动收尾撞在同一帧。
              if (!state.host.dictationProcessing) {
                const wasListening = state.host.isListening
                state.host.isListening = !wasListening
                state.host.dictationProcessing = false
                state.host.dictationPartial = ''
                // 真人提前点「听写中 · 点击结束」时，直接进入整理中再出结果；
                // 不再留给 2750ms 的自动收尾去抢（两件事同时发生会让动效随机丢一半）。
                if (wasListening) {
                  state.host.dictationProcessing = true
                  emitSnapshot()
                  window.setTimeout(() => {
                    if (state.host.isListening || !state.host.dictationProcessing) return
                    state.host.dictationProcessing = false
                    state.host.inputText = '请把地点甲的线索卡发给三号位。'
                    emitSnapshot()
                  }, 900)
                }
                if (state.host.isListening) {
                  // 口语碎片逐块到（设计稿驱动脚本 at(300 + i*440)、五个短语）：点下去 400ms 后开始吐字。
                  // app 按「收到的增量」上屏，所以这里发累计文本，增量正好是设计稿那五个短语（嗯那个/把线索/先发给/三号位吧/就是地点甲那张）。
                  const partials = ['嗯那个', '嗯那个把线索', '嗯那个把线索先发给', '嗯那个把线索先发给三号位吧', '嗯那个把线索先发给三号位吧就是地点甲那张']
                  partials.forEach((text, index) => {
                    window.setTimeout(() => {
                      if (!state.host.isListening) return
                      state.host.dictationPartial = text
                      emitSnapshot()
                    }, 400 + index * 440)
                  })
                  // 整理中 → 已整理：时刻对齐设计稿驱动脚本 at(2750) / at(3650)。
                  window.setTimeout(() => {
                    if (!state.host.isListening) return
                    state.host.isListening = false
                    state.host.dictationProcessing = true
                    state.host.dictationPartial = ''
                    emitSnapshot()
                  }, 2750)
                  window.setTimeout(() => {
                    if (state.host.isListening || !state.host.dictationProcessing) return
                    state.host.dictationProcessing = false
                    state.host.inputText = '请把地点甲的线索卡发给三号位。'
                    emitSnapshot()
                  }, 3650)
                }
              }
            }
            if (req.command === 'voice.cancel') {
              state.host.isListening = false
              state.host.dictationProcessing = false
              state.host.dictationPartial = ''
            }
            if (req.command === 'host.send') {
              const payload = req.payload as { text: string }
              state.host.messages.push({
                id: `m${state.host.messages.length + 1}`,
                author: '主持',
                text: payload.text,
                speechState: 'Done',
                speechNote: '朗读完',
                canReplay: true
              })
              state.host.inputText = ''
              state.host.dictationProcessing = false
            }
            if (req.command === 'session.pause-resume') {
              // 暂停/恢复是真实命令：设计稿 p4s3 的驱动就是点「恢复本局」。
              // 同一次点击可能被宿主重发；恢复只在「暂停中」时生效，重发就是空操作，不会来回翻。
              if (state.session.state === 'Paused') {
                state.session.revision++
                state.session.state = 'Running'
                state.session.actions = state.session.actions.map(action => action.command === 'session.pause-resume'
                  ? { ...action, label: '暂停' }
                  : (action.command === 'session.advance' || action.command === 'session.release')
                    ? { ...action, enabled: true }
                    : action)
                emitSnapshot()
                if (visualScene === 'p4s3') {
                  const [minutes, seconds] = state.session.label.split(':').map(Number)
                  let elapsed = (minutes || 0) * 60 + (seconds || 0)
                  const timer = window.setInterval(() => {
                    if (state.session.state !== 'Running') {
                      window.clearInterval(timer)
                      return
                    }
                    elapsed++
                    state.session.label = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`
                    emitSnapshot()
                  }, 1000)
                }
              }
            }
            if (req.command === 'session.vote') state.session.revision++
            if (req.command === 'session.start') {
              Object.assign(state.session, {
                hasSession: true,
                sessionId: state.session.sessionId ?? 'sess-prep',
                state: 'Running',
                label: '0:00',
                phaseTitle: '阅读剧本',
                phases: state.session.phases.map((phase, index) => ({
                  ...phase,
                  isCurrent: index === 0,
                  isPast: false,
                  status: index === 0 ? '进行中' : '未开始'
                })),
                actions: state.session.actions.map(action => action.command === 'session.start' ? { ...action, label: '已开局', enabled: false } : action)
              })
              state.session.revision++
            }
            if (req.command === 'session.dispatch-private-audio') {
              const audioState = state.session as unknown as { privateAudio: string; actions: Array<{ command: string; label: string; enabled: boolean }> }
              const deliver = (index: number, played: number) => {
                const segments = audioState.privateAudio.split('；')
                const segment = segments[index]
                if (!segment) return
                const label = segment.split('：')[0]
                segments[index] = `${label}：已送达 · 已听完 ${played}/1`
                audioState.privateAudio = segments.join('；')
                if (index === 2) audioState.actions = audioState.actions.filter(action => action.command !== 'session.dispatch-private-audio')
                emitSnapshot()
              }
              for (let index = 0; index < 3; index++) {
                window.setTimeout(() => deliver(index, 0), 920 + index * 220)
              }
            }
            if (req.command === 'session.reveal-submission') {
              const payload = req.payload as { submissionId?: string }
              const results = {
                choiceResults: [{ label: '查书房', count: 1 }, { label: '查走廊', count: 1 }],
                passcodes: [
                  { roleIndex: 0, code: '0419' }, { roleIndex: 1, code: '7283' }, { roleIndex: 2, code: '1506' },
                  { roleIndex: 3, code: '8842' }, { roleIndex: 4, code: '3917' }, { roleIndex: 5, code: '6054' }
                ]
              }
              const submissionState = state.session as unknown as { submissionProgress: Array<Record<string, unknown>>; revision: number }
              submissionState.submissionProgress = submissionState.submissionProgress.map(item => item.submissionId === payload.submissionId
                ? { ...item, revealed: true, ...(payload.submissionId === 'code' ? { passcodes: results.passcodes } : { choiceResults: results.choiceResults }) }
                : item)
              submissionState.revision++
            }
            if (req.command === 'session.reveal') {
              Object.assign(state.session, { revealedText: '合成演示：请按证据顺序回顾\n已经公开的推理经过。' })
              state.session.revision++
            }
            if (req.command === 'host.confirm-correction') {
              state.host.pendingCorrection = null
              const index = state.session.phases.findIndex(phase => phase.isCurrent)
              const target = index >= 0 && index + 1 < state.session.phases.length ? index + 1 : index
              if (target >= 0 && state.session.phases[target]) {
                state.session.phases = state.session.phases.map((phase, phaseIndex) => ({ ...phase, isCurrent: phaseIndex === target, isPast: phaseIndex < target, status: phaseIndex === target ? '进行中' : phaseIndex < target ? '已完成' : '未开始' }))
                state.session.phaseTitle = state.session.phases[target].title
                if (visualScene !== 'sC') {
                  state.session.actions = state.session.actions.map(action => action.command === 'session.advance' ? { ...action, label: `进入 · ${state.session.phases[target + 1]?.title ?? state.session.phases[target].title}` } : action)
                }
                state.host.messages.push({ id: `corr-${Date.now()}`, author: '流程已调整', text: `主持人已调整流程：${state.session.phaseTitle}`, speechState: 'Done', speechNote: '', canReplay: false })
              }
              state.session.revision++
            }
            if (req.command === 'host.dismiss-correction') {
              state.host.pendingCorrection = null
              state.session.revision++
            }
            if (req.command === 'session.revert') {
              const index = state.session.phases.findIndex(phase => phase.isCurrent)
              // 设计稿 sC 的退回目标就是「第一环 / 阅读剧本」（mock 桥即假后端，按设计稿给出终态）
              const target = visualScene === 'sC' ? 0 : index - 1
              if (index > 0 && target >= 0) {
                state.session.phases = state.session.phases.map((phase, phaseIndex) => ({ ...phase, isCurrent: phaseIndex === target, isPast: phaseIndex < target, status: phaseIndex === target ? '进行中' : phaseIndex < target ? '已完成' : '未开始' }))
                state.session.phaseTitle = state.session.phases[target].title
                if (visualScene !== 'sC') {
                  state.session.actions = state.session.actions.map(action => action.command === 'session.advance' ? { ...action, label: `进入 · ${state.session.phases[target + 1]?.title ?? state.session.phases[target].title}` } : action)
                }
              }
              state.session.revision++
            }
            if (req.command === 'wizard.back' || req.command === 'wizard.next') {
              const order = ['Folder', 'Groups', 'Extracting', 'Flow', 'Done']
              const stepIndex = Math.max(0, order.indexOf(state.wizard.step))
              const nextIndex = Math.min(order.length - 1, Math.max(0, stepIndex + (req.command === 'wizard.next' ? 1 : -1)))
              const labelOf: Record<string, string> = { Folder: '选文件夹', Groups: '分清材料', Extracting: '提取文本', Flow: '核对流程', Done: '完成导入' }
              state.wizard.step = order[nextIndex]
              state.wizard.label = labelOf[order[nextIndex]]
              if (order[nextIndex] === 'Extracting') { state.wizard.progress = '100%'; state.wizard.readiness = '' }
              syncWizardActions()
            }
            // 导入向导的编辑命令：假后端要像真宿一样落状态，否则界面点了不动、动效永远不开始。
            if (req.command === 'wizard.edit') {
              const edit = req.payload as { operation: string; value: string; row?: number; column?: number; cell?: number }
              const wiz = state.wizard as unknown as Record<string, unknown> & {
                groups: Array<{ kind: string }>
                flow: Array<Record<string, unknown>>
                cards: Array<{ requiresGrant: boolean; flipped: boolean; roles: string[]; sheets: Array<{ rows: number; columns: number; mirrored: boolean; cells: Array<{ label: string; present: boolean; recipient: string }> }> }>
              }
              const row = edit.row ?? 0, column = edit.column ?? 0, cell = edit.cell ?? 0
              if (edit.operation === 'title') wiz.title = edit.value
              else if (edit.operation === 'players') wiz.playerCount = Number(edit.value) || wiz.playerCount
              else if (edit.operation === 'group-kind') { if (wiz.groups[row]) { wiz.groups[row].kind = edit.value; syncWizardActions() } }
              else if (edit.operation === 'flow-title') { if (wiz.flow[row]) wiz.flow[row].title = edit.value }
              else if (edit.operation === 'flow-kind') { if (wiz.flow[row]) wiz.flow[row].kind = edit.value }
              else if (edit.operation === 'flow-hint') { if (wiz.flow[row]) wiz.flow[row].hint = edit.value }
              else if (edit.operation === 'flow-conditions') { if (wiz.flow[row]) wiz.flow[row].conditions = edit.value }
              else if (edit.operation === 'flow-move') {
                const target = edit.value === 'up' ? row - 1 : row + 1
                if (wiz.flow[row] && target >= 0 && target < wiz.flow.length) {
                  const [moved] = wiz.flow.splice(row, 1)
                  wiz.flow.splice(target, 0, moved)
                }
              }
              else if (edit.operation === 'card-rows') { const sheet = wiz.cards[row]?.sheets[column]; if (sheet) sheet.rows = Number(edit.value) || sheet.rows }
              else if (edit.operation === 'card-columns') { const sheet = wiz.cards[row]?.sheets[column]; if (sheet) sheet.columns = Number(edit.value) || sheet.columns }
              else if (edit.operation === 'card-mirror') { const sheet = wiz.cards[row]?.sheets[column]; if (sheet) sheet.mirrored = edit.value === 'true' }
              else if (edit.operation === 'card-recipient') { const target = wiz.cards[row]?.sheets[column]?.cells[cell]; if (target) target.recipient = edit.value }
              else if (edit.operation === 'card-grant') { if (wiz.cards[row]) wiz.cards[row].requiresGrant = edit.value === 'true' }
              else if (edit.operation === 'card-flip') { if (wiz.cards[row]) wiz.cards[row].flipped = edit.value === 'true' }
            }
            if (req.command === 'wizard.choose-folder') {
              // 真宿先把文件夹扫成材料组再回快照：界面据此走「文件夹飞入 → 逐行落位」。
              state.wizard.folderSelected = true
            }
            if (req.command === 'settings.toggle-mic-test') {
              // 「测试麦克风」是真实命令：麦克风电平柱的跳动动画（设计稿 #p5s3 .meters.on i）
              // 只在宿主把这个开关打开时才开始，所以假后端要跟着翻状态并给电平。
              // 电平给满：设计稿的 `--mh` 是 9/14/18/…22px 的满幅条，app 按真实电平缩放
              // （micLevel/100），给 62 会让关键帧值差出 1px 以上配不上。
              const setup = state.setup as unknown as { micTesting?: boolean; micLevel?: number }
              setup.micTesting = !setup.micTesting
              setup.micLevel = setup.micTesting ? 100 : 0
            }
            if (req.command === 'host.toggle-bgm') {
              // 「静音背景音乐」是开关命令（设计稿 #p3s6）：假后端翻 bgmMuted 并回快照。
              const hostForBgm = state.host as unknown as { bgmMuted?: boolean }
              hostForBgm.bgmMuted = !hostForBgm.bgmMuted
            }
            if (req.command === 'tablet.floor-next' || req.command === 'tablet.floor-select') {
              const p4Tablet = state.tablet as unknown as { floorQueue?: string[] }
              const queue = p4Tablet.floorQueue ?? []
              if (req.command === 'tablet.floor-next') {
                if (queue.length > 0) queue.shift()
              } else {
                const payload = req.payload as { roleName?: string }
                const index = queue.findIndex(role => role === payload.roleName)
                if (index > 0) queue.unshift(...queue.splice(index, 1))
              }
              p4Tablet.floorQueue = queue
            }
            if (req.command === 'tablet.edit') {
              // 平板权限编辑（设计稿 #p5s4）：授权、管理员、释放角色都要像真宿一样落状态。
              const edit = req.payload as { operation: string; row?: number; column?: number; desired?: boolean }
              const tabletState = state.tablet as unknown as {
                devices?: Array<{ id: string; label: string; roleName: string; admin: boolean; online: boolean }>
                roles?: Array<{ label: string; admin: boolean; cards: Array<{ label: string; granted: boolean }> }>
                adminCount?: number
                joinedRoles: string[]
                summary: string
              }
              const devices = tabletState.devices ?? []
              const roles = tabletState.roles ?? []
              const row = edit.row ?? 0
              if (edit.operation === 'device-admin') {
                devices.forEach((device, index) => { if (index === row) device.admin = edit.desired !== false })
                tabletState.adminCount = devices.filter(device => device.admin).length
              } else if (edit.operation === 'grant') {
                const card = roles[row]?.cards[edit.column ?? 0]
                if (card) card.granted = edit.desired !== false
              } else if (edit.operation === 'release-role') {
                const released = roles[row]
                if (released) {
                  tabletState.roles = roles.filter((_, index) => index !== row)
                  tabletState.devices = devices.filter(device => device.roleName !== released.label)
                  tabletState.joinedRoles = tabletState.joinedRoles.filter(role => role !== released.label)
                  tabletState.summary = `已加入 ${tabletState.joinedRoles.length} / 6：${tabletState.joinedRoles.join('、')}`
                }
              } else if (edit.operation === 'clear-admins') {
                devices.forEach(device => { device.admin = false })
                tabletState.adminCount = 0
              }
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
}
