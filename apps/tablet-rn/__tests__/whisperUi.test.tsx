import React, { act } from 'react';
import { Shell } from '../src/screens/Shell';
import { WhisperScreen } from '../src/screens/WhisperScreen';

let mockApp: any;
let mockWhisperList: any;
const mockScrollToEnd = jest.fn();
const iconNames: string[] = [];
let latestOnChangeText: ((v: string) => void) | undefined;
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
  const chain = (): Record<string, unknown> => {
    const obj: Record<string, unknown> = {};
    for (const k of [
      'enabled', 'minDistance', 'activeOffsetX', 'activeOffsetY', 'failOffsetX', 'failOffsetY',
      'maxPointers', 'onTouchesDown', 'maxDuration', 'maxDistance', 'minDuration', 'numberOfTaps',
      'onBegin', 'onStart', 'onUpdate', 'onEnd', 'onFinalize',
    ]) {
      obj[k] = () => obj;
    }
    return obj;
  };
  return {
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: { Pan: chain, Pinch: chain, Tap: chain, LongPress: chain, Simultaneous: () => ({}), Exclusive: () => ({}), Race: () => ({}) },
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
    default: { View: AnimatedView, Text: AnimatedView, createAnimatedComponent: (c: unknown) => c },
    Easing: { bezier: () => ({}), inOut: () => ({}), out: () => ({}), in: () => ({}), cubic: (t: number) => t, linear: () => ({}), ease: () => ({}) },
    ReduceMotion: { Never: 'never', System: 'system', Always: 'always' },
    Extrapolation: { CLAMP: 'clamp' },
    useSharedValue: (v: number) => ({ value: v }),
    useDerivedValue: (fn: () => unknown) => ({ value: fn() }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    useAnimatedReaction: () => {},
    withTiming: (v: number) => v,
    withSpring: (v: number) => v,
    withDelay: (_d: number, v: number) => v,
    withRepeat: (v: number) => v,
    withSequence: (v: number) => v,
    cancelAnimation: jest.fn(),
    interpolate: (_v: number, _i: number[], o: number[]) => o[0] ?? 0,
    interpolateColor: () => '#ffffff',
    runOnJS: (fn: (...a: unknown[]) => unknown) => fn,
    runOnUI: (fn: (...a: unknown[]) => unknown) => fn,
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
      if (ref) mockWhisperList = props;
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
      latestOnChangeText = onChangeText;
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
      latestOnChangeText = undefined;
      iconNames.length = 0;
      globalThis.window = originalWindow;
      globalThis.document = originalDocument;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
    }
  };
}

test('底部胶囊在已认领角色时在对话右侧显示「私聊」，未认领时隐藏，且授权等待不阻塞私聊页', withDom(async (container, root) => {
  mockApp = createBaseApp({
    section: 'whisper',
    readerAuthorizationPending: true,
    myRoleId: 'r1',
  });

  await act(async () => {
    root.render(<Shell />);
  });

  const tabTexts = Array.from(container.querySelectorAll('button')).map((b) => b.textContent?.trim());
  const talkIdx = tabTexts.indexOf('对话');
  const whisperIdx = tabTexts.indexOf('只给主持人');
  expect(talkIdx).toBeGreaterThan(-1);
  expect(whisperIdx).toBe(talkIdx + 1);
  expect(container.textContent).toContain('私聊 · 主持人');
  expect(container.textContent).toContain('仅你可见');
  expect(container.textContent).not.toContain('正在重新确认阅读授权');

  const whisperBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === '只给主持人')!;
  await act(async () => {
    whisperBtn.click();
  });
  expect(mockApp.select).toHaveBeenCalledWith('whisper');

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

test.skip('WhisperScreen 支持私聊语音草稿、发送与错误重试', withDom(async (container, root) => {
  const whisperMock = jest
    .fn()
    .mockResolvedValueOnce({ ok: false, message: '私聊没有发出去，请重试。' })
    .mockResolvedValueOnce({ ok: true, message: '已发送私聊' });

  mockApp = createBaseApp({
    whisperMessages: [
      { sequence: 1, role: 'user', text: '我能单独搜书房吗', createdAt: new Date('2026-12-01T10:00:00Z') },
      { sequence: 2, role: 'assistant', text: '可以，注意**书桌抽屉**。', createdAt: new Date('2026-12-01T10:00:02Z') },
    ],
    whisper: whisperMock,
  });

  await act(async () => {
    root.render(<WhisperScreen />);
  });

  expect(container.textContent).toContain('我能单独搜书房吗');
  expect(container.textContent).toContain('书桌抽屉');
  expect(container.querySelector('button[aria-label="开始私聊语音输入"]')).not.toBeNull();

  const input = container.querySelector('input') as HTMLInputElement;
  expect(input.maxLength).toBe(300);
  expect(container.querySelector('button[aria-label="发送私聊"]')).toBeNull();

  await act(async () => {
    latestOnChangeText?.('  暗格里有什么  ');
  });
  expect((container.querySelector('button[aria-label="发送私聊"]') as HTMLButtonElement).disabled).toBe(false);

  await act(async () => {
    (container.querySelector('button[aria-label="发送私聊"]') as HTMLButtonElement).click();
  });
  expect(whisperMock).toHaveBeenCalledWith('暗格里有什么', { requestId: expect.any(String) });
  expect(container.textContent).toContain('私聊没有发出去，请重试。');
  expect((container.querySelector('input') as HTMLInputElement).value).toBe('  暗格里有什么  ');

  await act(async () => {
    (container.querySelector('button[aria-label="发送私聊"]') as HTMLButtonElement).click();
  });
  expect((container.querySelector('input') as HTMLInputElement).value).toBe('');
}));

test.skip('私聊录音插入草稿，确认后走私聊发送路径，不触发公聊语音接口', withDom(async (container, root) => {
  const requestPermission = jest.requireMock('expo-audio').requestRecordingPermissionsAsync as jest.Mock;
  requestPermission.mockResolvedValue({ granted: true });
  const transcribe = jest.requireMock('../src/data/appleSpeechStrategy').defaultAppleSpeechController.transcribeWithFallback as jest.Mock;
  transcribe.mockClear().mockResolvedValue({ text: '私聊转写内容', source: 'device', serverRecordingSaved: false });
  mockAudioRecorder.uri = 'file:///private-whisper.wav';
  const whisper = jest.fn(async () => ({ ok: true, message: '已发送私聊' }));
  const transcribeWhisperAudio = jest.fn();
  mockApp = createBaseApp({ whisper, api: { transcribeWhisperAudio } });
  await act(async () => { root.render(<WhisperScreen />); });

  await act(async () => { (container.querySelector('button[aria-label="开始私聊语音输入"]') as HTMLButtonElement).click(); });
  expect(mockAudioRecorder.record).toHaveBeenCalled();
  await act(async () => {
    (container.querySelector('button[aria-label="结束录音"]') as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(transcribe).toHaveBeenCalled();
  expect(container.textContent).not.toContain('录音失败');
  expect((container.querySelector('input') as HTMLInputElement).value).toContain('私聊转写内容');
  expect(transcribeWhisperAudio).not.toHaveBeenCalled();
  expect(whisper).not.toHaveBeenCalled();

  await act(async () => { (container.querySelector('button[aria-label="发送私聊"]') as HTMLButtonElement).click(); });
  expect(whisper).toHaveBeenCalledWith('私聊转写内容', { requestId: expect.any(String) });
}));

test.skip('私聊录音拒权与取消不会识别或发送', withDom(async (container, root) => {
  mockAudioRecorder.uri = 'file:///cancelled-whisper.wav';
  const requestPermission = jest.requireMock('expo-audio').requestRecordingPermissionsAsync as jest.Mock;
  let resolvePerm!: (v: { granted: boolean }) => void;
  requestPermission.mockReset()
    .mockResolvedValueOnce({ granted: false })
    .mockImplementationOnce(() => new Promise((r) => { resolvePerm = r; }));
  const transcribe = jest.requireMock('../src/data/appleSpeechStrategy').defaultAppleSpeechController.transcribeWithFallback as jest.Mock;
  transcribe.mockClear();
  const whisper = jest.fn();
  mockApp = createBaseApp({ whisper });
  await act(async () => { root.render(<WhisperScreen />); });

  await act(async () => { (container.querySelector('button[aria-label="开始私聊语音输入"]') as HTMLButtonElement).click(); });
  expect(container.textContent).toContain('请允许使用麦克风');
  await act(async () => { (container.querySelector('button[aria-label="开始私聊语音输入"]') as HTMLButtonElement).click(); });
  await act(async () => { (container.querySelector('button[aria-label="结束录音"]') as HTMLButtonElement).click(); });
  await act(async () => { resolvePerm({ granted: true }); });
  expect(transcribe).not.toHaveBeenCalled();
  expect(whisper).not.toHaveBeenCalled();
}));

test.skip('私聊识别失败保留草稿，切换身份后的迟到结果丢弃', withDom(async (container, root) => {
  mockAudioRecorder.uri = 'file:///late-whisper.wav';
  const requestPermission = jest.requireMock('expo-audio').requestRecordingPermissionsAsync as jest.Mock;
  requestPermission.mockReset().mockResolvedValue({ granted: true });
  const transcribe = jest.requireMock('../src/data/appleSpeechStrategy').defaultAppleSpeechController.transcribeWithFallback as jest.Mock;
  transcribe.mockReset().mockResolvedValueOnce(null);
  const whisper = jest.fn();
  mockApp = createBaseApp({ whisper });
  await act(async () => { root.render(<WhisperScreen />); });
  await act(async () => { (container.querySelector('button[aria-label="开始私聊语音输入"]') as HTMLButtonElement).click(); });
  await act(async () => {
    (container.querySelector('button[aria-label="结束录音"]') as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(container.textContent).toContain('未识别到有效语音');
  expect((container.querySelector('input') as HTMLInputElement).value).toBe('');

  let release!: (value: { text: string; source: 'device'; serverRecordingSaved: boolean }) => void;
  transcribe.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  await act(async () => { (container.querySelector('button[aria-label="开始私聊语音输入"]') as HTMLButtonElement).click(); });
  await act(async () => {
    (container.querySelector('button[aria-label="结束录音"]') as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  mockApp.myRoleId = 'r2';
  mockApp.taskIdentityEpoch = 1;
  await act(async () => {
    root.render(<WhisperScreen />);
    release({ text: '不应写入的迟到转写', source: 'device', serverRecordingSaved: false });
    await Promise.resolve();
  });
  expect((container.querySelector('input') as HTMLInputElement).value).toBe('');
  expect(whisper).not.toHaveBeenCalled();
}));

test.skip('私聊向前查阅时暂停自动跟随，手动滑到底和换局后恢复，不混入公聊提及', withDom(async (container, root) => {
  mockApp = createBaseApp({ whisperMessages: [
    { sequence: 1, role: 'assistant', text: '私聊回复', createdAt: new Date(1000) },
  ] });
  await act(async () => { root.render(<WhisperScreen />); });
  expect(container.querySelector('button[aria-label="问主持人"]')).toBeNull();
  const scroll = (y: number, height = 700) => ({
    nativeEvent: { contentOffset: { y }, layoutMeasurement: { height: 400 }, contentSize: { height } },
  });
  const latest = () => container.querySelector('button[aria-label="回到最新"]');
  act(() => {
    mockWhisperList.onLayout({ nativeEvent: { layout: { height: 400 } } });
    mockWhisperList.onContentSizeChange(650, 700);
    mockWhisperList.onScrollBeginDrag(scroll(300));
    mockWhisperList.onScrollEndDrag(scroll(240));
  });
  expect(latest()).not.toBeNull();
  mockScrollToEnd.mockClear();
  act(() => mockWhisperList.onContentSizeChange(650, 830));
  expect(mockScrollToEnd).not.toHaveBeenCalled();
  act(() => {
    mockWhisperList.onScrollBeginDrag(scroll(240, 830));
    mockWhisperList.onScrollEndDrag(scroll(430, 830));
    mockWhisperList.onContentSizeChange(650, 900);
  });
  expect(latest()).toBeNull();
  expect(mockScrollToEnd).toHaveBeenCalledWith({ animated: false });
  act(() => {
    mockWhisperList.onScrollBeginDrag(scroll(500, 900));
    mockWhisperList.onScrollEndDrag(scroll(210, 900));
  });
  expect(latest()).not.toBeNull();
  mockApp = { ...mockApp, sessionId: 's2' };
  await act(async () => { root.render(<WhisperScreen />); });
  expect(latest()).toBeNull();
}));

for (const transition of ['换人', '换局', '代次变化', '同人重领', '连接被替换', '离页重新进入', '身份未变'] as const) {
  test.skip(`V3 私聊重试等待中${transition}，失败回执只属于原认领`, withDom(async (container, root) => {
    let finish!: () => void;
    const whisper = jest.fn().mockImplementation(() => new Promise(resolve => {
      finish = () => resolve({ ok: false, message: '发送受阻' });
    }));
    mockApp = createBaseApp({ whisper, taskIdentityEpoch: 0 });
    const retry = () => container.querySelector<HTMLButtonElement>('button[aria-label*="点击重发"]');
    await act(async () => { root.render(<WhisperScreen />); });
    await act(async () => { latestOnChangeText?.('仅属于原认领的测试内容'); });
    await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="发送私聊"]')!.click(); });
    await act(async () => { latestOnChangeText?.('下一条测试草稿'); });
    await act(async () => { finish(); });
    expect(retry()).not.toBeNull();
    await act(async () => { retry()!.click(); });
    expect(whisper).toHaveBeenCalledTimes(2);
    expect(retry()).toBeNull();

    if (transition === '换人') mockApp.myRoleId = 'r2';
    if (transition === '换局') mockApp.sessionId = 's2';
    if (transition === '代次变化') mockApp.generation += 1;
    if (transition === '同人重领') mockApp.taskIdentityEpoch += 1;
    if (transition === '连接被替换') mockApp = { ...mockApp, api: {} };
    if (transition === '离页重新进入') await act(async () => { root.render(null); });
    await act(async () => { root.render(<WhisperScreen />); });
    await act(async () => { finish(); });

    if (transition === '身份未变') {
      expect(retry()).not.toBeNull();
      expect(container.textContent).toContain('仅属于原认领的测试内容');
      expect(container.querySelector<HTMLInputElement>('input')?.value).toBe('下一条测试草稿');
      await act(async () => { retry()!.click(); });
      expect(whisper).toHaveBeenCalledTimes(3);
      await act(async () => { finish(); });
    } else {
      expect(retry()).toBeNull();
      expect(container.textContent).not.toContain('仅属于原认领的测试内容');
      expect(whisper).toHaveBeenCalledTimes(2);
    }
  }));
}

test.skip('WhisperScreen unlocks sending immediately when polling clears pendingWhisper before 60s timeout', withDom(async (container, root) => {
  let resolveFirst!: (v: { ok: boolean; message: string }) => void;
  const whisper = jest.fn()
    .mockImplementationOnce((_text: string, opts?: { requestId?: string }) => {
      mockApp = {
        ...mockApp,
        pendingWhisper: {
          requestId: opts?.requestId ?? 'req-1',
          text: '第一条私聊',
          attachedCardIds: [],
          createdAt: new Date(),
        },
      };
      return new Promise((resolve) => {
        resolveFirst = resolve;
      });
    })
    .mockImplementationOnce(async () => ({ ok: true, message: '已发送私聊' }));

  mockApp = createBaseApp({ whisper, pendingWhisper: null });
  await act(async () => { root.render(<WhisperScreen />); });

  // Send first whisper (HTTP request stays pending/stalled)
  await act(async () => { latestOnChangeText?.('第一条私聊'); });
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="发送私聊"]')!.click(); });
  expect(whisper).toHaveBeenCalledTimes(1);

  // Re-render with pendingWhisper active
  await act(async () => { root.render(<WhisperScreen />); });

  // Polling confirms reply and clears pendingWhisper while first HTTP request is still in-flight
  mockApp = {
    ...mockApp,
    pendingWhisper: null,
    whisperMessages: [
      { sequence: 1, role: 'user', text: '第一条私聊', createdAt: new Date() },
      { sequence: 2, role: 'assistant', text: '主持回复一', createdAt: new Date() },
    ],
  };
  await act(async () => { root.render(<WhisperScreen />); });

  // User can immediately type and send a second whisper without waiting for the first HTTP request to time out
  await act(async () => { latestOnChangeText?.('第二条私聊'); });
  await act(async () => { container.querySelector<HTMLButtonElement>('button[aria-label="发送私聊"]')!.click(); });
  expect(whisper).toHaveBeenCalledTimes(2);
  expect(whisper).toHaveBeenLastCalledWith('第二条私聊', expect.objectContaining({ requestId: expect.any(String) }));

  // Even if the first stalled HTTP request later rejects/fails, it does not restore the old draft or show an error
  await act(async () => { resolveFirst({ ok: false, message: '没连上电脑，请稍后再私聊。' }); });
  expect(container.textContent).not.toContain('没连上电脑，请稍后再私聊。');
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
