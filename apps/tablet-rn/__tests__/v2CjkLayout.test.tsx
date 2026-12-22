import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { SONG, V2Provider, resolveV2Colors } from '../src/v2/theme';
import { ConnectView } from '../src/v2-pages/ConnectView';
import { SecretSubmissionOverlay } from '../src/v2-pages/SecretSubmissionOverlay';
import { PhaseDrawer } from '../src/v2-pages/PhaseDrawer';
import { ChatCore } from '../src/v2-pages/ChatCore';
import { ReadingSettingsModal } from '../src/v2-pages/ReadingSettingsModal';
import { WaveBars, computeWaveBarCount } from '../src/v2-pages/kitExtra';

const { createRoot } = require('react-dom/client');

const mockLayoutHandlers = new Map<string, (e: { nativeEvent: { layout: { width: number; height: number } } }) => void>();
const mockCapturedStyles = new Map<string, Record<string, unknown>>();

function mockFlattenStyle(style: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const visit = (s: unknown) => {
    if (!s) return;
    if (Array.isArray(s)) {
      s.forEach(visit);
    } else if (typeof s === 'object') {
      Object.assign(out, s as Record<string, unknown>);
    }
  };
  visit(style);
  return out;
}

jest.mock('@react-native-masked-view/masked-view', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
  };
});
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
    enabled: chain,
    activeOffsetX: chain,
    failOffsetY: chain,
    maxPointers: chain,
    minDistance: chain,
    maxDuration: chain,
    maxDistance: chain,
    minDuration: chain,
    numberOfTaps: chain,
    onTouchesDown: chain,
    onBegin: chain,
    onStart: chain,
    onUpdate: chain,
    onEnd: chain,
    onFinalize: chain,
  });
  return {
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, LongPress: chain, Simultaneous: () => ({}), Exclusive: () => ({}), Race: () => ({}) },
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children, testID, style }: { children?: React.ReactNode; testID?: string; style?: unknown }) =>
    React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(mockFlattenStyle(style)) }, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (C: any) => C },
    Easing: { bezier: () => () => 0, linear: () => 0, inOut: () => () => 0, out: () => () => 0, in: () => () => 0, cubic: (t: number) => t, ease: () => 0 },
    useDerivedValue: (fn: () => unknown) => ({ value: fn() }),
    Extrapolation: { CLAMP: 'clamp' },
    ReduceMotion: { Never: 'never' },
    interpolate: (v: number) => v,
    runOnJS: (fn: any) => fn,
    useSharedValue: (v: any) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: any) => v,
    withDelay: (_d: number, v: any) => v,
    withRepeat: (v: any) => v,
    withSpring: (v: any) => v,
  };
});

jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios', select: (spec: Record<string, unknown>) => spec.ios ?? spec.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children, testID, style, onLayout }: any) => {
      const flat = mockFlattenStyle(style);
      if (testID) mockCapturedStyles.set(testID, flat);
      if (testID && typeof onLayout === 'function') mockLayoutHandlers.set(testID, onLayout);
      return React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(flat) }, children);
    },
    Text: ({ children, testID, style, accessibilityRole }: any) => {
      const flat = mockFlattenStyle(style);
      if (testID) mockCapturedStyles.set(testID, flat);
      return React.createElement(
        'span',
        { 'data-testid': testID, role: accessibilityRole, 'data-style': JSON.stringify(flat) },
        children,
      );
    },
    ScrollView: React.forwardRef(({ children, testID, style }: any, _ref: any) =>
      React.createElement('div', { 'data-testid': testID, 'data-style': JSON.stringify(mockFlattenStyle(style)) }, children),
    ),
    FlatList: React.forwardRef(({ data, renderItem, ListHeaderComponent, ListFooterComponent, testID }: any, _ref: any) =>
      React.createElement(
        'div',
        { 'data-testid': testID },
        ListHeaderComponent ?? null,
        (data ?? []).map((item: any, index: number) =>
          React.createElement(React.Fragment, { key: item?.id ?? index }, renderItem({ item, index })),
        ),
        ListFooterComponent ?? null,
      ),
    ),
    Pressable: ({ children, testID, style, onPress, disabled, accessibilityLabel, accessibilityRole }: any) => {
      const flat = mockFlattenStyle(typeof style === 'function' ? style({ pressed: false }) : style);
      if (testID) mockCapturedStyles.set(testID, flat);
      return React.createElement(
        'button',
        {
          'data-testid': testID,
          'data-style': JSON.stringify(flat),
          'aria-label': accessibilityLabel,
          role: accessibilityRole,
          disabled: !!disabled,
          onClick: () => !disabled && onPress?.(),
        },
        typeof children === 'function' ? children({ pressed: false }) : children,
      );
    },
    TextInput: React.forwardRef(({ testID, value, onChangeText, accessibilityLabel }: any, _ref: any) =>
      React.createElement('input', {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        value: value ?? '',
        onChange: (e: any) => onChangeText?.(e.target.value),
      }),
    ),
    useWindowDimensions: () => ({ width: 768, height: 1024 }),
  };
});

function mount(element: React.ReactElement) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prevAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = dom.window as any;
  globalThis.document = dom.window.document;
  actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
  mockLayoutHandlers.clear();
  mockCapturedStyles.clear();

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  act(() => {
    root.render(
      <V2Provider dark glass="regular" reduced={false}>
        {element}
      </V2Provider>,
    );
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = prevAct;
    },
  };
}

describe('Tablet v2 CJK layout & overflow fixes', () => {
  test('ConnectView uses minHeight and explicit lineHeight on connect-error-text for multi-line CJK alerts', () => {
    const longError = '当前局域网内未能发现主持电脑，请核对主机是否已开启同一无线网络并重新核对房间码';
    const view = mount(
      <ConnectView
        status="not-found"
        roomCode="1234"
        onChangeRoomCode={() => {}}
        errorMessage={longError}
        onConnect={() => {}}
      />,
    );
    try {
      const errNode = view.container.querySelector('[data-testid="connect-error-text"]');
      expect(errNode?.textContent).toBe(longError);
      expect(errNode?.getAttribute('role')).toBe('alert');
      const style = mockCapturedStyles.get('connect-error-text')!;
      expect(style.height).toBeUndefined();
      expect(typeof style.minHeight).toBe('number');
      expect(style.minHeight as number).toBeGreaterThan(0);
      expect(typeof style.lineHeight).toBe('number');
      expect(style.lineHeight as number).toBeGreaterThan(style.fontSize as number);
    } finally {
      view.unmount();
    }
  });

  test('SecretSubmissionOverlay optionRow uses minHeight with padding and explicit choice lineHeight', () => {
    const view = mount(
      <SecretSubmissionOverlay
        expanded
        submitted={false}
        online
        items={[
          {
            id: 'q1',
            kind: 'SecretChoice',
            title: '请从以下两项较长的线索假设中选择其一',
            options: [
              '案发当晚十一点半左右在三楼书房门口见过管家拿着带血的铜钥匙离开',
              '午夜钟声敲响之前书房里已经传出重物倒地与玻璃碎裂的声响',
            ],
          },
        ]}
        drafts={{}}
        selections={{ q1: ['案发当晚十一点半左右在三楼书房门口见过管家拿着带血的铜钥匙离开'] }}
        onToggleExpanded={() => {}}
        onChangeDraft={() => {}}
        onToggleOption={() => {}}
        onSubmit={() => {}}
      />,
    );
    try {
      const opt0 = view.container.querySelector('[data-testid="secret-opt-press-0"]')!;
      const opt1 = view.container.querySelector('[data-testid="secret-opt-press-1"]')!;
      const rowStyle = mockCapturedStyles.get('secret-opt-press-0')!;
      expect(rowStyle.height).toBeUndefined();
      expect(rowStyle.minHeight).toBe(68);
      expect(rowStyle.paddingVertical).toBeGreaterThan(0);

      const selectedTextStyle = JSON.parse(opt0.querySelector('span')!.getAttribute('data-style')!);
      const unselectedTextStyle = JSON.parse(opt1.querySelector('span')!.getAttribute('data-style')!);
      expect(selectedTextStyle.lineHeight).toBeGreaterThan(selectedTextStyle.fontSize);
      expect(unselectedTextStyle.lineHeight).toBeGreaterThan(unselectedTextStyle.fontSize);
    } finally {
      view.unmount();
    }
  });

  test('PhaseDrawer phase-player-footer text wraps cleanly with flex, flexShrink, and explicit lineHeight', () => {
    const view = mount(
      <PhaseDrawer
        visible
        phases={[{ id: 'p1', title: '第一幕搜证' }]}
        currentPhaseIndex={0}
        mode="mid"
        isAdmin={false}
        adminName=""
        adminAvatar={{ kind: 'initials', name: '管' }}
        paused={false}
        devices={[]}
        stories={[]}
        onClose={() => {}}
        onStartGame={() => {}}
        onAdvancePhase={() => {}}
        onOverrideCheckpoint={() => {}}
        onTogglePause={() => {}}
        onReplay={() => {}}
        onHostCommand={() => {}}
        onRevertPhase={() => {}}
        onRevealTruth={() => {}}
        onSelectStory={() => {}}
        onRestartGame={() => {}}
        onEndGame={() => {}}
      />,
    );
    try {
      const footer = view.container.querySelector('[data-testid="phase-player-footer"]')!;
      const spans = Array.from(footer.querySelectorAll('span'));
      const noticeSpan = spans.find(s => s.textContent?.includes('还没有管理员'));
      expect(noticeSpan).toBeDefined();
      const style = JSON.parse(noticeSpan!.getAttribute('data-style')!);
      expect(style.flex).toBe(1);
      expect(style.flexShrink).toBe(1);
      expect(style.lineHeight).toBeGreaterThan(style.fontSize);
    } finally {
      view.unmount();
    }
  });

  test('ChatCore proposalCap shrinks long CJK proposal titles and MessageAudioBlock uses responsive WaveBars', () => {
    const longTitle = '全员已完成第一轮搜证并核对完时间线，是否立刻推进到下一环节进入公聊集中推理';
    const view = mount(
      <ChatCore
        section="talk"
        frame={{
          onSection: () => {},
          fresh: [],
          seat: { name: '林黛玉', avatar: null, admin: true },
          onSeat: () => {},
          onDevices: () => {},
          phase: { number: 1, name: '第一幕搜证' },
          onPhase: () => {},
          network: 'online',
          onReconnect: () => {},
          onSettings: () => {},
        }}
        isAdmin
        online
        hostBusy={false}
        playback="idle"
        onTogglePlayback={() => {}}
        onStopPlayback={() => {}}
        hostAvatar={{ kind: 'initials', name: '主' }}
        meAvatar={{ kind: 'initials', name: '我' }}
        roles={[]}
        messages={[
          {
            id: 'm1',
            kind: 'host',
            showHeader: true,
            isLatest: true,
            text: '请听本幕语音并确认推进提议。',
            audio: {
              id: 'a1',
              playing: false,
              isPrivate: true,
              onTogglePlay: () => {},
            },
            proposal: {
              label: longTitle,
              onConfirm: () => {},
              onDismiss: () => {},
            },
          },
        ]}
        draft=""
        onDraftChange={() => {}}
        attachedCardIds={[]}
        availableCards={[]}
        clueImage={() => null}
        groupName={g => g}
        onAttachCardsChange={() => {}}
        onSend={() => {}}
        voiceState="idle"
        onMicPress={() => {}}
        onFlipClue={() => {}}
        onToggleClueSeen={() => {}}
        onClueShown={() => {}}
      />,
    );
    try {
      const labelSpan = Array.from(view.container.querySelectorAll('span')).find(
        s => s.textContent === longTitle,
      );
      expect(labelSpan).toBeDefined();
      const labelStyle = JSON.parse(labelSpan!.getAttribute('data-style')!);
      expect(labelStyle.flexShrink).toBe(1);
      expect(labelStyle.lineHeight).toBeGreaterThan(labelStyle.fontSize);

      const wave = view.container.querySelector('[data-testid="audio-clip-a1-wave"]')!;
      expect(wave).not.toBeNull();
      const waveStyle = mockCapturedStyles.get('audio-clip-a1-wave')!;
      expect(waveStyle.flex).toBe(1);
      expect(waveStyle.minWidth).toBe(0);
      expect(wave.children.length).toBe(8);

      // Simulate narrow column layout (e.g. 120px) -> fewer bars than 46
      const onLayout = mockLayoutHandlers.get('audio-clip-a1-wave')!;
      act(() => {
        onLayout({ nativeEvent: { layout: { width: 120, height: 44 } } });
      });
      expect(wave.children.length).toBe(computeWaveBarCount(120, 5, 8, 46));
      expect(wave.children.length).toBeLessThan(46);

      // Simulate wide column layout (e.g. 500px) -> caps at maxCount 46
      act(() => {
        onLayout({ nativeEvent: { layout: { width: 500, height: 44 } } });
      });
      expect(wave.children.length).toBe(46);
    } finally {
      view.unmount();
    }
  });

  test('computeWaveBarCount and WaveBars keep fixed count backward compatible and avoid re-render loops', () => {
    expect(computeWaveBarCount(0, 5, 8, 46)).toBe(8);
    expect(computeWaveBarCount(100, 5, 8, 46)).toBe(13);
    expect(computeWaveBarCount(600, 5, 8, 46)).toBe(46);

    let renderCount = 0;
    function Probe() {
      renderCount += 1;
      return (
        <>
          <WaveBars testID="fixed-wave" seed={3} count={18} gap={4} />
          <WaveBars testID="auto-wave" seed={5} gap={5} minCount={8} maxCount={46} />
        </>
      );
    }

    const view = mount(<Probe />);
    try {
      expect(view.container.querySelector('[data-testid="fixed-wave"]')!.children.length).toBe(18);
      expect(mockLayoutHandlers.has('fixed-wave')).toBe(false);

      const autoWave = view.container.querySelector('[data-testid="auto-wave"]')!;
      expect(autoWave.children.length).toBe(8);
      const onLayout = mockLayoutHandlers.get('auto-wave')!;
      const before = renderCount;

      act(() => {
        onLayout({ nativeEvent: { layout: { width: 160, height: 30 } } });
      });
      expect(autoWave.children.length).toBe(computeWaveBarCount(160, 5, 8, 46));

      // Repeating an equivalent width that produces the same integer count must not re-render
      const afterFirst = renderCount;
      act(() => {
        onLayout({ nativeEvent: { layout: { width: 161, height: 30 } } });
      });
      expect(renderCount).toBe(afterFirst);
      expect(afterFirst).toBe(before);
    } finally {
      view.unmount();
    }
  });

  test('ReadingSettingsModal styles wallpaperError with SONG/c.acc and allows offline row to wrap', () => {
    const colors = resolveV2Colors(true);
    const view = mount(
      <ReadingSettingsModal
        visible
        onClose={() => {}}
        layout="orig"
        onChangeLayout={() => {}}
        themeMode="night"
        onChangeThemeMode={() => {}}
        paperTone="nr"
        onChangePaperTone={() => {}}
        flipMode="tap"
        onChangeFlipMode={() => {}}
        glass="regular"
        onChangeGlass={() => {}}
        wallpaperError="壁纸文件读取失败，请重新选择本地照片"
        offlineStatusText="已缓存 18 / 24 页，正在校验离线副本"
        onPickWallpaper={() => {}}
        onResetWallpaper={() => {}}
        onCheckOffline={() => {}}
        onClearOffline={() => {}}
        onExportLeaderboard={() => {}}
        onExportData={() => {}}
      />,
    );
    try {
      const panel = view.container.querySelector('[data-testid="settings"]');
      expect(panel).not.toBeNull();
      expect(view.container.textContent).toContain('壁纸文件读取失败，请重新选择本地照片');
      expect(view.container.textContent).toContain('已缓存 18 / 24 页，正在校验离线副本');
      expect(view.container.querySelector('[data-testid="set-tone-night"]')).not.toBeNull();
      expect(view.container.querySelector('[data-testid="set-offline"]')).not.toBeNull();
    } finally {
      view.unmount();
    }
  });
});
