import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AppState } from '../src/data/appState';
import { parseRoleReadingStagePlan } from '../src/data/models';
import { V2Provider } from '../src/v2/theme';
import { ReaderView, type ReaderPageItem, type ReaderViewProps } from '../src/v2-pages/ReaderView';

const { createRoot } = require('react-dom/client');

jest.mock('@react-native-masked-view/masked-view', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  };
});
jest.mock('expo-haptics', () => ({
  selectionAsync: async () => {},
  impactAsync: async () => {},
  notificationAsync: async () => {},
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));
jest.mock('../src/data/avatarSync', () => ({
  deleteLocalPhotoIfUnused: async () => {},
  loadStoredAvatarChoice: async () => null,
  pickAndPersistAvatarPhoto: async () => null,
  saveStoredAvatarChoice: async () => {},
  shouldHealMyAvatar: () => false,
  uploadAvatarChoice: async () => {},
}));
jest.mock('../src/data/offlineReaderCache', () => ({
  getAvailableDiskSpace: async () => 1024 * 1024 * 1024,
  OfflineReaderCache: class {
    complete = false;
    clear() {}
    has() { return false; }
    pathFor() { return null; }
  },
}));
jest.mock('../src/data/rolePdfStore', () => ({ clearGeneratedRolePdf: async () => {} }));
jest.mock('expo-blur', () => ({ BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null }));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  const shape = () => React.createElement('div');
  return {
    __esModule: true,
    default: box,
    Circle: shape,
    Ellipse: shape,
    Line: shape,
    Path: shape,
    Polyline: shape,
    Rect: shape,
    Defs: box,
    RadialGradient: box,
    Stop: shape,
  };
});
jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => ({
    enabled: () => chain(),
    activeOffsetX: () => chain(),
    failOffsetY: () => chain(),
    maxPointers: () => chain(),
    minDistance: () => chain(),
    maxDuration: () => chain(),
    maxDistance: () => chain(),
    onTouchesDown: () => chain(),
    onStart: () => chain(),
    onUpdate: () => chain(),
    onEnd: () => chain(),
    onFinalize: () => chain(),
  });
  return {
    PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2 },
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: () => chain(),
      Pinch: () => chain(),
      Tap: () => chain(),
      LongPress: () => chain(),
      Simultaneous: () => ({}),
      Race: () => ({}),
    },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const ViewComp = ({ children, testID, style }: any) =>
    React.createElement('div', { 'data-testid': testID, style }, children);
  return {
    __esModule: true,
    default: { View: ViewComp, createAnimatedComponent: (C: any) => C },
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: (fn: any) => (typeof fn === 'function' ? fn() : {}),
    withTiming: (v: any) => v,
    withSpring: (v: any) => v,
    withRepeat: (v: any) => v,
    withDelay: (_d: any, v: any) => v,
    withSequence: (...args: any[]) => args[args.length - 1],
    runOnJS: (fn: any) => fn,
    Easing: { bezier: () => (t: number) => t, linear: (t: number) => t, out: (f: any) => f, inOut: (f: any) => f },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const mk = (tag: string) => ({ children, testID, onPress, disabled, accessibilityLabel, ...rest }: any) =>
    React.createElement(
      tag,
      {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        disabled: Boolean(disabled),
        onClick: disabled ? undefined : onPress,
      },
      children,
    );
  return {
    Platform: { OS: 'ios', select: (obj: any) => obj.ios ?? obj.default },
    StyleSheet: {
      create: (s: any) => s,
      flatten: (s: any) => (Array.isArray(s) ? Object.assign({}, ...s) : s ?? {}),
      absoluteFill: {},
      absoluteFillObject: {},
      hairlineWidth: 1,
    },
    Dimensions: {
      get: () => ({ width: 1194, height: 834 }),
      addEventListener: () => ({ remove: () => {} }),
    },
    useWindowDimensions: () => ({ width: 1194, height: 834, scale: 2, fontScale: 1 }),
    NativeModules: {},
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
      announceForAccessibility: () => {},
    },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
    View: mk('div'),
    Text: mk('span'),
    ScrollView: mk('div'),
    Pressable: mk('button'),
    TextInput: mk('input'),
    Image: { resolveAssetSource: () => null },
  };
});

function createPages(count: number): ReaderPageItem[] {
  return Array.from({ length: count }, (_, idx) => ({
    index: idx,
    pageNum: idx + 1,
    source: null,
  }));
}

function baseReaderProps(overrides: Partial<ReaderViewProps> = {}): ReaderViewProps {
  return {
    section: 'book',
    frame: {
      fresh: [],
      availableSections: ['book', 'cards', 'talk', 'whisper'],
      onSection: () => {},
      seat: { name: '侦探', avatar: null, admin: false },
      onSeat: () => {},
      onDevices: () => {},
      phase: { number: 1, name: '第一幕阅读' },
      onPhase: () => {},
      network: 'online',
      onReconnect: () => {},
      onSettings: () => {},
    },
    pages: createPages(8),
    displayTotalPages: 8,
    currentIndex: 0,
    onChangeIndex: () => {},
    openedPages: 1,
    layout: 'orig',
    onChangeLayout: () => {},
    paperTone: 'orig',
    flipMode: 'swipe',
    strokesByKey: {},
    penTool: 'pen',
    penColor: '#111111',
    penBarOpen: false,
    fingerWriting: false,
    canUndo: false,
    canRedo: false,
    onTogglePenBar: () => {},
    onChangePenTool: () => {},
    onChangePenColor: () => {},
    onCommitStroke: () => {},
    onEraseAt: () => {},
    onUndo: () => {},
    onRedo: () => {},
    onClearPage: () => {},
    ...overrides,
  };
}

describe('AI 停读点与一键批量拆封（AppState + ReaderView）', () => {
  test('AppState 一键拆封本阶段并严守停读点反越界红线（含单页拆封）', async () => {
    const app = new AppState();
    app.rolePageCount = 8;
    app.openedPages = 1;
    app.readingStages = parseRoleReadingStagePlan({
      allowedStageIndex: 1,
      allowedMaxPage: 4,
      stages: [
        { stageIndex: 1, stageId: 'stage-1', label: '第一幕', startPage: 1, endPage: 4, stopEvidence: '请停止阅读' },
        { stageIndex: 2, stageId: 'stage-2', label: '第二幕', startPage: 5, endPage: 8, stopEvidence: null },
      ],
    });

    expect(app.allowedMaxPhysicalPage).toBe(4);
    expect(app.currentStageUnsealInfo).toMatchObject({
      stageIndex: 1,
      label: '第一幕',
      endPage: 4,
      displayEndPage: 4,
      completed: false,
      hasNextStage: true,
    });

    // 反越界红线：尝试批量拆封至第 5 页（跨过第 4 页停读点）必须被拒绝且不污染 openedPages
    const crossBatch = await app.openCurrentStage(5);
    expect(crossBatch.ok).toBe(false);
    expect(crossBatch.boundaryExceeded).toBe(true);
    expect(app.openedPages).toBe(1);

    // 单页手动拆封在边界内（第 2 页）仍保留可用
    expect(app.openPage(2)).toBe(true);
    expect(app.openedPages).toBe(2);

    // 一键拆封本阶段（至第 4 页）
    const okBatch = await app.openCurrentStage();
    expect(okBatch.ok).toBe(true);
    expect(app.openedPages).toBe(4);
    expect(app.currentStageUnsealInfo?.completed).toBe(true);

    // 幂等重复点击：不越界、保持在第 4 页
    const repeat = await app.openCurrentStage();
    expect(repeat.ok).toBe(true);
    expect(app.openedPages).toBe(4);

    // 单页手动拆封尝试翻开第 5 页：必须被停读边界拦截，且触发 onRejected
    const onRejected = jest.fn();
    expect(app.openPage(5, undefined, onRejected)).toBe(false);
    expect(onRejected).toHaveBeenCalledTimes(1);
    expect(app.openedPages).toBe(4);
  });

  test('ReaderView 阅读页与跳页总览展示一键拆封按钮，本阶段拆完后隐藏按钮并显示已拆封提示', () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const onUnsealStage = jest.fn();

    // 1. 未拆完本阶段：显示「一键拆封本阶段（至第 4 页）」按钮并可点击
    act(() => {
      root.render(
        <V2Provider dark={false} glass="solid" reduced>
          <ReaderView
            {...baseReaderProps({
              openedPages: 1,
              stageUnseal: {
                stageLabel: '第一幕',
                displayEndPage: 4,
                completed: false,
                hasNextStage: true,
                onUnsealStage,
              },
            })}
          />
        </V2Provider>,
      );
    });

    const btn = container.querySelector('[data-testid="reader-stage-unseal-btn"]') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn?.textContent).toContain('一键拆封本阶段（至第 4 页）');
    expect(container.querySelector('[data-testid="reader-stage-completed-badge"]')).toBeNull();

    act(() => {
      btn!.click();
    });
    expect(onUnsealStage).toHaveBeenCalledTimes(1);

    // 2. 跳页总览同样提供一键拆封本阶段入口
    act(() => {
      root.render(
        <V2Provider dark={false} glass="solid" reduced>
          <ReaderView
            {...baseReaderProps({
              openedPages: 1,
              jumpOpen: true,
              stageUnseal: {
                stageLabel: '第一幕',
                displayEndPage: 4,
                completed: false,
                hasNextStage: true,
                onUnsealStage,
              },
            })}
          />
        </V2Provider>,
      );
    });

    const jumpBtn = container.querySelector('[data-testid="jump-stage-unseal-btn"]') as HTMLButtonElement | null;
    expect(jumpBtn).not.toBeNull();
    expect(jumpBtn?.textContent).toContain('一键拆封本阶段（至第 4 页）');

    // 3. 本阶段已全部拆封：隐藏批量拆封按钮，改为简短「本阶段已拆完」提示，并在 2 秒后淡出隐藏
    jest.useFakeTimers();
    try {
      act(() => {
        root.render(
          <V2Provider dark={false} glass="solid" reduced>
            <ReaderView
              {...baseReaderProps({
                openedPages: 4,
                jumpOpen: false,
                stageUnseal: {
                  stageLabel: '第一幕',
                  displayEndPage: 4,
                  completed: true,
                  hasNextStage: true,
                  onUnsealStage,
                },
              })}
            />
          </V2Provider>,
        );
      });

      expect(container.querySelector('[data-testid="reader-stage-unseal-btn"]')).toBeNull();
      const badge = container.querySelector('[data-testid="reader-stage-completed-badge"]');
      expect(badge).not.toBeNull();
      expect(badge?.textContent).toBe('本阶段已拆完');

      act(() => {
        jest.advanceTimersByTime(2050);
      });
      expect(container.querySelector('[data-testid="reader-stage-completed-badge"]')).toBeNull();
      expect(container.querySelector('[data-testid="reader-stage-unseal-row"]')).toBeNull();
    } finally {
      jest.useRealTimers();
    }

    // 4. stageUnseal 为 null 时不渲染提示条
    act(() => {
      root.render(
        <V2Provider dark={false} glass="solid" reduced>
          <ReaderView
            {...baseReaderProps({
              openedPages: 4,
              jumpOpen: false,
              stageUnseal: null,
            })}
          />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="reader-stage-unseal-row"]')).toBeNull();

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  test('在线对局中管理员放行第 2 阶段后，poll() 在 sameLiveGame 路径实时同步 readingStages 并恢复一键拆封', async () => {
    const app = new AppState();
    let serverAllowedStage = 1;
    let serverOpenedPages = 1;

    const stages = [
      { stageIndex: 1, stageId: 'stage-1', label: '第一幕', startPage: 1, endPage: 4, stopEvidence: '请停止阅读' },
      { stageIndex: 2, stageId: 'stage-2', label: '第二幕', startPage: 5, endPage: 7, stopEvidence: '此处停读' },
      { stageIndex: 3, stageId: 'stage-3', label: '尾声', startPage: 8, endPage: 8, stopEvidence: null },
    ];

    const currentReadingStagesPayload = () => ({
      allowedStageIndex: serverAllowedStage,
      allowedMaxPage: stages[serverAllowedStage - 1]!.endPage,
      stages,
    });

    const fakeApi: any = {
      base: 'http://127.0.0.1:43123',
      device: 'dev-live-sync',
      clearEtags: jest.fn(),
      jsonConditional: jest.fn(async (path: string) => {
        if (path === '/tablet/catalog') {
          return {
            status: 'ok',
            data: {
              storyTitle: '古堡谜案',
              storyState: 'Ready',
              generation: 1,
              sessionId: 'sess-live-1',
              sessionStarted: true,
              roles: [{ roleId: 'role-a', displayName: '侦探' }],
              cards: [],
              claimedRoles: ['role-a'],
              mine: 'role-a',
              isAdmin: false,
              hasAdmin: true,
              cardViews: {},
              devices: [{ id: 'd1', label: 'iPad', isAdmin: false, isSelf: true, roleId: 'role-a', online: true }],
              readingStages: currentReadingStagesPayload(),
            },
          };
        }
        if (path.startsWith('/tablet/public')) {
          return {
            status: 'ok',
            data: { sessionId: 'sess-live-1', generation: 1, messages: [], nextSequence: 0 },
          };
        }
        if (path.startsWith('/tablet/ui')) {
          return {
            status: 'ok',
            data: {
              sessionId: 'sess-live-1',
              contentGeneration: 1,
              phaseId: 'p1',
              revision: 1,
              phaseTitle: '阅读阶段',
              phaseIndex: 0,
              phaseCount: 2,
              phases: [],
              controls: [],
            },
          };
        }
        return { status: 'notModified' };
      }),
      post: jest.fn(async (path: string, body?: Record<string, unknown>) => {
        if (path === '/tablet/role/open-stage') {
          const allowedMax = stages[serverAllowedStage - 1]!.endPage;
          const target = typeof body?.targetPage === 'number' ? body.targetPage : allowedMax;
          if (target > allowedMax) {
            return {
              status: 409,
              text: async () => JSON.stringify({ opened: false, code: 'STOP_POINT_BOUNDARY_EXCEEDED', openedPages: serverOpenedPages, allowedMaxPage: allowedMax }),
            };
          }
          serverOpenedPages = Math.max(serverOpenedPages, target);
          return {
            status: 200,
            text: async () => JSON.stringify({ opened: true, openedPages: serverOpenedPages, allowedMaxPage: allowedMax }),
          };
        }
        return { status: 200, text: async () => '{}' };
      }),
      json: jest.fn(async (path: string) => {
        if (path === '/tablet/role/book') {
          return {
            storyTitle: '古堡谜案',
            chapters: [],
            sourcePageCount: 8,
            openedPages: serverOpenedPages,
            readingStages: currentReadingStagesPayload(),
          };
        }
        return null;
      }),
    };

    // 模拟已进入对局并拆完第 1 阶段（1..4 页）
    app.api = fakeApi;
    app.stage = 'inGame';
    app.myRoleId = 'role-a';
    app.rolePageCount = 8;
    app.openedPages = 4;
    serverOpenedPages = 4;
    app.readingStages = parseRoleReadingStagePlan(currentReadingStagesPayload());
    (app as any)._sessionId = 'sess-live-1';
    (app as any)._generation = 1;
    app.catalog = {
      storyTitle: '古堡谜案',
      storyState: 'Ready',
      generation: 1,
      sessionId: 'sess-live-1',
      sessionStarted: true,
      roles: [{ roleId: 'role-a', displayName: '侦探' }],
      cards: [],
      claimedRoles: new Set(['role-a']),
      mine: 'role-a',
      isAdmin: false,
      hasAdmin: true,
      hasCardViews: true,
      cardViews: {},
      readingStages: app.readingStages,
    };
    app.online = true;
    (app as any).syncReaderOwner = jest.fn(async () => {});
    (app as any).syncReaderCache = jest.fn(async () => {});
    (app as any).refreshWhispers = jest.fn(async () => {});
    (app as any).flushQueuedCardViews = jest.fn(async () => {});
    (app as any).maybeHealMyAvatar = jest.fn(() => {});

    // 1. 第 1 阶段已拆完：按钮应隐藏，且第 5 页（第 2 阶段）被本地上限拦住
    expect(app.currentStageUnsealInfo?.completed).toBe(true);
    expect(app.allowedMaxPhysicalPage).toBe(4);
    expect(app.openPage(5)).toBe(false);

    // 2. 管理员放行第 2 阶段，玩家端收到 state 事件后触发 poll()（sameLiveGame === true）
    const notifyListener = jest.fn();
    const unsub = app.subscribe(notifyListener);
    serverAllowedStage = 2;

    await app.poll();
    unsub();

    // 3. 验证 readingStages 自动推进到第 2 阶段（allowedMaxPage=7），触发界面刷新且一键拆封按钮恢复
    expect(notifyListener).toHaveBeenCalled();
    expect(app.readingStages?.allowedStageIndex).toBe(2);
    expect(app.allowedMaxPhysicalPage).toBe(7);
    expect(app.currentStageUnsealInfo).toMatchObject({
      stageIndex: 2,
      label: '第二幕',
      endPage: 7,
      displayEndPage: 7,
      completed: false,
      hasNextStage: true,
    });

    // 4. 玩家点击一键拆封第 2 阶段：成功推进至第 7 页，但第 8 页（第 3 阶段）仍被拦截
    const stage2Res = await app.openCurrentStage();
    expect(stage2Res.ok).toBe(true);
    expect(app.openedPages).toBe(7);
    expect(app.currentStageUnsealInfo?.completed).toBe(true);
    expect(app.openPage(8)).toBe(false);
  });
});
