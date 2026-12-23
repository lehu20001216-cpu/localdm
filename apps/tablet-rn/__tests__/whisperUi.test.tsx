import React, { act } from 'react';
import { Shell } from '../src/screens/Shell';
import { WhisperScreen } from '../src/screens/WhisperScreen';

let mockApp: any;
const mockScrollToEnd = jest.fn();
const iconNames: string[] = [];
const mockAudioRecorder = {
  uri: null as string | null,
  prepareToRecordAsync: jest.fn(async () => {}),
  record: jest.fn(),
  stop: jest.fn(async () => {}),
};
const mockWavBytes = new Uint8Array([82, 73, 70, 70, 38, 0, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32, 16, 0, 0, 0, 1, 0, 1, 0, 128, 62, 0, 0, 0, 125, 0, 0, 2, 0, 16, 0, 100, 97, 116, 97, 2, 0, 0, 0, 0, 0]);

jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('expo-crypto', () => ({}));
jest.mock('expo-keep-awake', () => ({ useKeepAwake: () => {} }));
jest.mock('expo-audio', () => ({
  __esModule: true,
  IOSOutputFormat: { LINEARPCM: 'lpcm' },
  RecordingPresets: { HIGH_QUALITY: { extension: '.wav', ios: {} } },
  requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: false })),
  setAudioModeAsync: jest.fn(async () => {}),
  useAudioRecorder: () => mockAudioRecorder,
}));
jest.mock('expo-file-system', () => ({ File: class { exists = false; constructor(_uri: string) {} bytes = async () => mockWavBytes; delete = () => {}; } }));
jest.mock('../src/data/useAndroidPcmRecorder', () => ({ useAndroidPcmRecorder: () => null }));
jest.mock('../src/data/appleSpeechStrategy', () => ({
  defaultAppleSpeechController: {
    warmUp: jest.fn(async () => null),
    transcribeWithFallback: jest.fn(async () => ({ text: '私聊转写内容', source: 'device', serverRecordingSaved: false })),
  },
}));
jest.mock('../src/data/nativeBridge', () => ({
  isNativeAppleSpeechAvailable: () => false,
  isNativePencilKitAvailable: () => false,
  getNativeImageViewerModule: () => null,
  PencilKitBridge: new Proxy({}, { get: () => jest.fn() }),
}));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-blur', () => ({
  BlurView: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: { children?: React.ReactNode }) => children ?? null,
  isLiquidGlassAvailable: () => false,
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('react-native-gesture-handler', () => {
  const chain = (): unknown => {
    const proxy: unknown = new Proxy({}, { get: () => () => proxy });
    return proxy;
  };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, LongPress: chain, Simultaneous: chain, Exclusive: chain, Race: chain },
  };
});
jest.mock('@react-native-masked-view/masked-view', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  const AnimatedView = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);
  return {
    __esModule: true,
    default: { View: AnimatedView, createAnimatedComponent: (c: unknown) => c },
    Easing: { bezier: () => ({}), inOut: () => ({}), out: () => ({}), cubic: () => ({}), linear: () => ({}) },
    ReduceMotion: { Never: 'never', System: 'system', Always: 'always' },
    Extrapolation: { CLAMP: 'clamp' },
    runOnJS: (fn: unknown) => fn,
    useSharedValue: (v: number) => ({ value: v }),
    useDerivedValue: (f: () => unknown) => ({ value: f() }),
    useAnimatedStyle: () => ({}),
    useAnimatedReaction: () => {},
    cancelAnimation: () => {},
    withTiming: (v: number) => v,
    withSpring: (v: number) => v,
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
  };
});
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('react-native', () => {
  const React = require('react');
  return {
    Platform: { OS: 'ios' },
    Keyboard: { addListener: () => ({ remove: () => {} }) },
    StyleSheet: {
      create: (styles: unknown) => styles,
      absoluteFill: {},
      hairlineWidth: 1,
    },
    View: ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children),
    Text: ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children),
    ScrollView: React.forwardRef((props: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({ scrollToEnd: mockScrollToEnd }), []);
      return React.createElement('div', null, props.children);
    }),
    TextInput: ({
      value,
      onChangeText,
      placeholder,
      editable = true,
      maxLength,
    }: {
      value?: string;
      onChangeText?: (v: string) => void;
      placeholder?: string;
      editable?: boolean;
      maxLength?: number;
    }) => {
      return React.createElement('input', {
        value: value ?? '',
        placeholder,
        disabled: !editable,
        maxLength,
        readOnly: true,
      });
    },
    Image: () => null,
    useWindowDimensions: () => ({ width: 1180, height: 820 }),
    Pressable: ({
      children,
      onPress,
      disabled,
      accessibilityLabel,
    }: {
      children: React.ReactNode;
      onPress?: () => void;
      disabled?: boolean;
      accessibilityLabel?: string;
    }) => React.createElement('button', { onClick: onPress, disabled, 'aria-label': accessibilityLabel }, children),
  };
});
jest.mock('../src/data/storage', () => ({
  getPref: jest.fn(async () => null),
  removePref: jest.fn(async () => {}),
  setPref: jest.fn(async () => {}),
}));
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/AmbientBackdrop', () => ({ AmbientBackdrop: () => null }));
jest.mock('../src/data/fakeAssets', () => ({ resolveImageSource: () => null }));
jest.mock('../src/data/pageImages', () => ({
  seatArtImageSource: () => null,
  cardImageSource: () => ({ uri: null }),
  pageImageSource: () => ({ uri: null }),
}));
jest.mock('../src/components/AppIcon', () => ({
  AppIcon: ({ name }: { name: string }) => {
    iconNames.push(name);
    const React = require('react');
    return React.createElement('span', { 'data-icon': name });
  },
}));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const shape = (tag: string) => ({ children }: { children?: React.ReactNode }) =>
    React.createElement(tag, null, children);
  return {
    __esModule: true,
    default: shape('svg'),
    Svg: shape('svg'),
    Circle: shape('circle'),
    Defs: shape('defs'),
    Ellipse: shape('ellipse'),
    G: shape('g'),
    Line: shape('line'),
    LinearGradient: shape('linearGradient'),
    Path: shape('path'),
    RadialGradient: shape('radialGradient'),
    Rect: shape('rect'),
    Stop: shape('stop'),
  };
});
jest.mock('../src/data/rolePdfExport', () => ({
  exportRolePdf: jest.fn(async () => ({ ok: true, message: '' })),
}));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
jest.mock('../src/screens/ReaderScreen', () => ({ ReaderScreen: () => null }));
jest.mock('../src/screens/CardsScreen', () => ({ CardsScreen: () => null }));
jest.mock('../src/screens/TalkScreen', () => {
  const React = require('react');
  return { TalkScreen: () => React.createElement('div', { 'data-screen': 'talk' }, 'TalkStage') };
});
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    bg: '#090C0B',
    panel: '#131816',
    ink: '#fff',
    ink2: '#eee',
    ink3: '#ddd',
    brass: '#D9B26F',
    brassHi: '#E8CC99',
    glassFillTop: '#333',
    glassBorder: '#555',
    line: '#444',
    on: '#000',
    ok: '#0a0',
    warn: '#fa0',
    high: '#a00',
  }),
}));

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

function createBaseApp(overrides: Record<string, unknown> = {}) {
  return {
    isAdmin: false,
    night: 'dim',
    immersive: false,
    bookViewOpen: false,
    section: 'book',
    online: true,
    readerNotes: {},
    cardsToPrepare: 0,
    cardsPrepared: 0,
    hostSpeaking: false,
    hostBusy: false,
    hasNewCards: false,
    unreadTalk: 0,
    readingSheetOpen: false,
    phaseSheetOpen: false,
    roleSheetOpen: false,
    handbookPageCount: 0,
    truthUnlocked: false,
    truthPageCount: 0,
    readerAuthorizationPending: false,
    sessionId: 's1',
    generation: 1,
    api: {},
    myRoleId: 'r1',
    myRole: { roleId: 'r1', displayName: '沈知微' },
    ui: { phaseTitle: '第一幕 · 相逢', phaseIndex: 1, phaseCount: 5 },
    catalog: {
      storyState: 'Ready',
      roles: [{ roleId: 'r1', displayName: '沈知微' }],
      devices: [],
    },
    whisperMessages: [],
    select: jest.fn(),
    whisper: jest.fn(async () => ({ ok: true, message: '已发送私聊' })),
    notify: () => {},
    ...overrides,
  };
}

function withDom(fn: (container: HTMLElement, root: any) => Promise<void>) {
  return async () => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>');
    const originalWindow = globalThis.window;
    const originalDocument = globalThis.document;
    const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previousAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;
    globalThis.window = dom.window;
    globalThis.document = dom.window.document;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = true;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      await fn(container, root);
    } finally {
      await act(async () => root.unmount());
      mockApp = undefined;
      iconNames.length = 0;
      globalThis.window = originalWindow;
      globalThis.document = originalDocument;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
    }
  };
}

test('认领了角色才能换到只给主持人，且授权等待不阻塞私聊页', withDom(async (container, root) => {
  mockApp = createBaseApp({
    section: 'whisper',
    readerAuthorizationPending: true,
    myRoleId: 'r1',
  });

  await act(async () => {
    root.render(<Shell />);
  });

  // 说给谁在输入条左边换
  expect(container.querySelector('[data-testid="talk-to"]')?.textContent ?? container.textContent).toContain('大家只给主持人');
  expect(container.textContent).toContain('不想让别人听见的，在这儿问');
  expect(container.textContent).not.toContain('正在重新确认阅读授权');

  const toAll = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === '大家')!;
  await act(async () => {
    toAll.click();
  });
  expect(mockApp.select).toHaveBeenCalledWith('talk');

  mockApp = createBaseApp({
    section: 'whisper',
    myRoleId: null,
    myRole: null,
  });
  await act(async () => {
    root.render(<Shell />);
  });
  expect(Array.from(container.querySelectorAll('button')).map((b) => b.textContent?.trim())).not.toContain('只给主持人');
  expect(container.textContent).toContain('TalkStage');
}));

test('WhisperScreen V2 renderInput reflects voiceBusy during cancelVoice cleanup', withDom(async (_container, root) => {
  const { requestRecordingPermissionsAsync } = jest.requireMock('expo-audio') as {
    requestRecordingPermissionsAsync: jest.Mock;
  };
  const transcribe = jest.requireMock('../src/data/appleSpeechStrategy').defaultAppleSpeechController
    .transcribeWithFallback as jest.Mock;
  requestRecordingPermissionsAsync.mockReset().mockResolvedValue({ granted: true });
  transcribe.mockReset().mockResolvedValue({ text: '私聊转写内容', source: 'device', serverRecordingSaved: false });
  mockAudioRecorder.uri = 'file:///tmp/whisper-v2-busy.wav';

  let latestBinding: import('../src/screens/ChatPort').WhisperBinding | null = null;
  const renderChat = (binding: import('../src/screens/ChatPort').WhisperBinding) => {
    latestBinding = binding;
    return <div data-voice-state={binding.composer.voiceState} />;
  };

  mockApp = createBaseApp({ pendingWhisper: null });
  const flush = async () => {
    for (let i = 0; i < 12; i += 1) {
      await Promise.resolve();
    }
  };

  try {
    await act(async () => {
      root.render(<WhisperScreen isActive={true} renderChat={renderChat} />);
    });
    expect(latestBinding).not.toBeNull();
    expect(latestBinding!.composer.voiceState).toBe('idle');
    expect(latestBinding!.composer.inputLocked).toBe(false);
    expect(latestBinding!.composer.canUndoVoice).toBe(false);

    // Complete one voice dictation so voiceInsertion exists and canUndoVoice becomes true.
    await act(async () => {
      latestBinding!.composer.onMicPress();
      await flush();
    });
    expect(latestBinding!.composer.voiceState).toBe('recording');

    await act(async () => {
      latestBinding!.composer.onMicPress();
      await flush();
    });
    expect(latestBinding!.composer.draft).toBe('私聊转写内容');
    expect(latestBinding!.composer.voiceState).toBe('idle');
    expect(latestBinding!.composer.inputLocked).toBe(false);
    expect(latestBinding!.composer.canUndoVoice).toBe(true);

    // Start a second recording, then leave the page while recorder.stop() stays pending.
    let resolveCancelStop!: () => void;
    mockAudioRecorder.stop.mockImplementationOnce(
      () => new Promise<void>((resolve) => {
        resolveCancelStop = resolve;
      }),
    );

    await act(async () => {
      latestBinding!.composer.onMicPress();
      await flush();
    });
    expect(latestBinding!.composer.voiceState).toBe('recording');

    await act(async () => {
      root.render(<WhisperScreen isActive={false} renderChat={renderChat} />);
      await Promise.resolve();
    });

    // During cancelVoice teardown (voiceMode === 'idle', voiceBusy === true), V2 renderInput must stay locked & transcribing.
    expect(latestBinding!.composer.voiceState).toBe('transcribing');
    expect(latestBinding!.composer.inputLocked).toBe(true);
    expect(latestBinding!.composer.canUndoVoice).toBe(false);
    expect(latestBinding!.composer.tip).toContain('录音已中断');

    // Once teardown finishes, V2 renderInput returns to idle, unlocked, and undoable.
    await act(async () => {
      resolveCancelStop();
      await flush();
    });
    expect(latestBinding!.composer.voiceState).toBe('idle');
    expect(latestBinding!.composer.inputLocked).toBe(false);
    expect(latestBinding!.composer.canUndoVoice).toBe(true);

    // Dismissing the tip clears the interruption banner cleanly.
    await act(async () => {
      latestBinding!.composer.onDismissTip?.();
    });
    expect(latestBinding!.composer.tip).toBeNull();
  } finally {
    requestRecordingPermissionsAsync.mockResolvedValue({ granted: false });
    mockAudioRecorder.uri = null;
  }
}));
