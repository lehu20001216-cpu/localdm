/**
 * 平板端 V2 语义化层级常量（zIndex）。
 *
 * 约定：
 * 1. 严禁使用 `99999` 等魔法数字；所有跨浮层叠放关系必须在此集中定义。
 * 2. 所有常驻提示条、倒计时胶囊、Toast 与管理员提示横幅（42..46）必须严格低于
 *    所有抽屉、附卡面板、居中弹窗与顶层浮层宿主（60..80），确保任意弹窗打开时不被遮挡。
 */
export const V2_LAYERS = {
  /** 授权重确认遮罩：低于顶栏/底栏，保持导航可点击 */
  reauth: 15,
  /** Frame 顶栏与底部导航栏 */
  frameChrome: 20,
  /** 聊天页悬浮辅助按钮（回到最新、状态浮条） */
  floatingControl: 21,
  /** 聊天页输入栏 */
  composer: 22,
  /** 顶部悬浮胶囊（下载进度、主持状态） */
  floatingPill: 24,
  /** 轻弹出菜单点击外部关闭遮罩 */
  menuBackdrop: 25,
  /** 聊天页底部停靠层与轻弹出菜单（+菜单、@提及栏） */
  bottomDock: 30,
  /** 全局倒计时悬浮胶囊（严格低于所有弹窗/抽屉） */
  countdownBanner: 42,
  /** 全局提示条 / @提及 Toast（严格低于所有弹窗/抽屉） */
  toast: 44,
  /** 全局管理员提示横幅（严格低于所有弹窗/抽屉） */
  adminBanner: 46,
  /** 壳层旧版底部胶囊（低于 overlayHost） */
  shellCapsule: 50,
  /** 离线小游戏覆层宿主（高于主局页面，严格低于抽屉与主局强制弹窗） */
  minigameHost: 58,
  /** 离线小游戏顶部提醒横幅（高于小游戏内容，严格低于抽屉与主局强制弹窗） */
  minigameBanner: 59,
  /** 抽屉类浮层（PhaseDrawer、通用 Modal） */
  drawer: 60,
  /** 底部附卡抽屉（clue-attach-sheet） */
  sheet: 61,
  /** 标准居中弹窗（DevicesModal、ReadingSettingsModal、RoleSeatModal、PdfExportModal、AvatarPickerModal、SecretSubmissionOverlay 等） */
  modal: 62,
  /** 弹窗内悬浮关闭按钮 */
  modalClose: 63,
  /** 高优先级确认弹窗（DisconnectConfirmModal） */
  confirmModal: 64,
  /** 顶层选择/二次确认弹窗（StoryPickerModal、phase-confirm-layer） */
  topModal: 65,
  /** Shell 顶层 V2 浮层宿主（高于所有常驻栏、倒计时、Toast、管理员提示条） */
  overlayHost: 80,
  /** 无障碍跳过导航链接（仅 Web 聚焦可见） */
  skipLink: 100,
} as const;

export type V2LayerName = keyof typeof V2_LAYERS;
