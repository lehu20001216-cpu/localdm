// 无剧透合成演示数据，仅供离线演示、截图与单元测试使用，不含任何真实剧本正文。

export const FIXTURE_CATALOG: Record<string, unknown> = {
  storyTitle: '雨停之前',
  storyState: 'Ready',
  generation: 0,
  sessionId: 'session-spike',
  roles: [
    { roleId: 'role-1', displayName: '合成角色 1', publicDescription: '站在廊下躲雨的旅人，手里提着一只旧皮箱。' },
    { roleId: 'role-2', displayName: '合成角色 2', publicDescription: '管理老站台与钟楼钥匙的管理员。' },
    { roleId: 'role-3', displayName: '合成角色 3', publicDescription: '刚抵达小镇的访客，随身带着借阅卡。' },
    { roleId: 'role-4', displayName: '合成角色 4', publicDescription: '经营河边茶室的店主，记得每位客人的口音。' },
    { roleId: 'role-5', displayName: '合成角色 5', publicDescription: '在图书室修补旧书的装帧师。' },
    { roleId: 'role-6', displayName: '合成角色 6', publicDescription: '傍晚总在石桥边下棋的镇民。' },
  ],
  cards: [
    { cardId: 'card-1', displayName: '书房记事', groupName: '地点', sourceOrder: 1, isAvailable: true, hasBack: true, frontWidth: 996, frontHeight: 648 },
    { cardId: 'card-2', displayName: '窗台水迹', groupName: '地点', sourceOrder: 2, isAvailable: true, hasBack: false, frontWidth: 996, frontHeight: 648 },
    { cardId: 'card-3', displayName: '长廊足印', groupName: '地点', sourceOrder: 3, isAvailable: true, hasBack: true, frontWidth: 996, frontHeight: 648 },
    { cardId: 'card-4', displayName: '信箱封条', groupName: '地点', sourceOrder: 4, isAvailable: true, hasBack: false, frontWidth: 996, frontHeight: 648 },
    { cardId: 'card-5', displayName: '旧照片', groupName: '回忆', sourceOrder: 5, isAvailable: true, hasBack: true, frontWidth: 648, frontHeight: 996 },
    { cardId: 'card-6', displayName: '铜钥匙', groupName: '随身物品', sourceOrder: 6, isAvailable: true, hasBack: false, frontWidth: 996, frontHeight: 648 },
    { cardId: 'card-7', displayName: '二楼未发卡片', groupName: '第二轮搜证', sourceOrder: 7, isAvailable: false, notReadyReason: '尚未分发' },
  ],
  claimedRoles: ['role-2'],
  cardViews: {
    'card-1': { seen: true, showBack: false, version: 1 },
  },
};

export const FIXTURE_ROLE_BOOK: Record<string, unknown> = {
  roleId: 'role-3',
  storyTitle: '雨停之前',
  sourcePageCount: 15,
  publicHandbookPageCount: 12,
  truthUnlocked: true,
  truthPageCount: 6,
  openedPages: 2,
  chapters: [
    {
      chapterId: 'ch-1',
      title: '抵达',
      blocks: [
        { blockId: 'ch-1-title', kind: 'ChapterTitle', text: '抵达', sourcePageNumber: 1 },
        {
          blockId: 'ch-1-p1',
          kind: 'Paragraph',
          text: '你抵达小镇的时候，雨刚刚停。站台上的屋檐还在滴水，一滴落下，另一滴紧跟着，把午后的安静敲出很轻的回声。',
          sourcePageNumber: 1,
        },
        {
          blockId: 'ch-1-p2',
          kind: 'Paragraph',
          text: '你在长椅上坐了一会儿，没有急着打开行李。站台对面的小店已经亮起灯，门口挂着一块手写的牌子。',
          sourcePageNumber: 1,
        },
      ],
    },
    {
      chapterId: 'ch-2',
      title: '旧书与午后',
      blocks: [
        { blockId: 'ch-2-title', kind: 'ChapterTitle', text: '旧书与午后', sourcePageNumber: 2 },
        {
          blockId: 'ch-2-p1',
          kind: 'Paragraph',
          text: '图书室就在大树后面。推门进去，首先看见的是一张很长的木桌，靠窗的一侧放着几只陶瓷杯。',
          sourcePageNumber: 2,
        },
      ],
    },
  ],
};

export const FIXTURE_UI: Record<string, unknown> = {
  sessionId: 'session-spike',
  contentGeneration: 0,
  phaseId: 'phase-search',
  revision: 1,
  voteRoundId: 'session-spike:phase-search:1',
  phaseTitle: '第一轮搜证',
  phaseIndex: 3,
  phaseCount: 7,
  hint: '合成提示：把线索卡摆开再讨论。',
  previousPhaseTitle: '开场读本',
  phases: [
    { phaseId: 'phase-1', title: '开场说明', status: 'Done' },
    { phaseId: 'phase-2', title: '读第一幕', status: 'Done' },
    { phaseId: 'phase-search', title: '第一轮搜证', status: 'Current' },
    { phaseId: 'phase-4', title: '集中讨论', status: 'Upcoming' },
    { phaseId: 'phase-5', title: '第二轮搜证', status: 'Upcoming' },
    { phaseId: 'phase-6', title: '匿名投票', status: 'Upcoming' },
    { phaseId: 'phase-7', title: '真相复盘', status: 'Upcoming' },
  ],
  controls: [
    { kind: 'Advance', label: '下一环节', visible: true, enabled: true },
    { kind: 'ReleaseMaterials', label: '发材料', visible: true, enabled: true },
    { kind: 'Reveal', label: '公开真相', visible: true, enabled: true },
    { kind: 'RevertPhase', label: '退回上一环节', visible: true, enabled: true },
    { kind: 'Complete', label: '结束推进 · 复盘', visible: true, enabled: true },
    { kind: 'PauseResume', label: '暂停', visible: true, enabled: true },
  ],
  controlsNote: '可在平板或电脑上操作',
  pendingMaterialCount: 2,
  releasedMaterialCount: 2,
  voteProgress: {
    submittedCount: 4,
    requiredCount: 6,
    canVote: true,
    roles: ['合成角色 1', '合成角色 2', '合成角色 4', '合成角色 5', '合成角色 6', '弃票'],
  },
  reviewUnlocked: true,
  reviewPageCount: 6,
  hostActions: {
    opening: false,
    askStatus: true,
    askRules: true,
    replay: true,
    confirmCorrection: true,
    dismissCorrection: true,
    correctionId: 'demo-proposal-1',
    correctionText: 'DM 提议：推进到「集中讨论」环节。',
  },
};

export const FIXTURE_PUBLIC: Record<string, unknown> = {
  sessionId: 'session-spike',
  messages: [
    {
      sequence: 1,
      author: 'System',
      kind: 'FlowEvent',
      text: '第三环 · 第一轮搜证',
      createdAt: '2026-01-01T20:00:00Z',
    },
    {
      sequence: 2,
      author: 'Player',
      kind: 'PlayerSpeech',
      text: '我想先去看看站台那边的信箱，这张封条的折痕有点奇怪。',
      createdAt: '2026-01-01T20:01:00Z',
      blocks: [
        {
          kind: 'text',
          text: '我想先去看看站台那边的信箱，这张封条的折痕有点奇怪。',
        },
        {
          kind: 'clue_card',
          cards: [
            { cardId: 'card-4', label: '信箱封条', side: 'front', hasBack: false },
          ],
        },
      ],
    },
    {
      sequence: 3,
      author: 'Host',
      kind: 'HostReply',
      text: '信箱周边的几张公开线索已经放在桌面，你可以结合 **角色本第 2 页** 和 **流程手册第 1 页** 核对时间线。',
      createdAt: '2026-01-01T20:02:00Z',
      blocks: [
        {
          kind: 'text',
          text: '信箱周边的几张公开线索已经放在桌面，你可以结合 **角色本第 2 页** 和 **流程手册第 1 页** 核对时间线。',
        },
        {
          kind: 'clue_card',
          cards: [
            { cardId: 'card-1', label: '书房记事', side: 'front', hasBack: true },
            { cardId: 'card-2', label: '窗台水迹', side: 'front', hasBack: false },
            { cardId: 'card-3', label: '长廊足印', side: 'front', hasBack: true },
          ],
        },
        {
          kind: 'entity_link',
          targetType: 'card',
          targetId: 'card-4',
          label: '信箱封条',
        },
        {
          kind: 'entity_link',
          targetType: 'role_page',
          targetId: 'role-3',
          label: '角色本 · 旧书与午后',
          page: 2,
        },
        {
          kind: 'entity_link',
          targetType: 'manual_page',
          targetId: 'manual',
          label: '流程手册 · 搜证规则',
          page: 1,
        },
        {
          kind: 'action_card',
          proposalKind: 'AdvancePhase',
          label: '推进到「集中讨论」环节',
        },
      ],
    },
  ],
  nextSequence: 3,
  host: { busy: false, speaking: false },
};

export const FIXTURE_WHISPER: Record<string, unknown>[] = [
  {
    sequence: 1,
    role: 'user',
    text: '主持人，这张旧照片背面写着的时间跟我剧本里对不上。',
    createdAt: '2026-01-01T20:03:00Z',
    blocks: [
      {
        kind: 'text',
        text: '主持人，这张旧照片背面写着的时间跟我剧本里对不上。',
      },
      {
        kind: 'clue_card',
        cards: [
          { cardId: 'card-5', label: '旧照片', side: 'front', hasBack: true },
        ],
      },
    ],
  },
  {
    sequence: 2,
    role: 'assistant',
    text: '建议先翻看 **旧照片背面** 的手写日期，再对照你角色本第 2 页在图书室停留的记录。',
    createdAt: '2026-01-01T20:03:20Z',
    blocks: [
      {
        kind: 'text',
        text: '建议先翻看 **旧照片背面** 的手写日期，再对照你角色本第 2 页在图书室停留的记录。',
      },
      {
        kind: 'clue_card',
        cards: [
          { cardId: 'card-5', label: '旧照片（背面）', side: 'back', hasBack: true },
        ],
      },
      {
        kind: 'entity_link',
        targetType: 'role_page',
        targetId: 'role-3',
        label: '回到角色本第 2 页',
        page: 2,
      },
      {
        kind: 'entity_link',
        targetType: 'card',
        targetId: 'card-6',
        label: '查看铜钥匙',
      },
    ],
  },
];
