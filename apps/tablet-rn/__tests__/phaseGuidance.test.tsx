/** 卡点原因展示与强推、以及本环 hint / 新增线索组行为测试。 */
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { parseTableUi, type ClueCard } from '../src/data/models';
import { Talk, type TalkMessage, type TalkProps } from '../src/v3/Talk';
import { Phase, type PhaseProps } from '../src/v3/Phase';
import { phaseProps } from './helpers/phaseProps';

const mockEl = (tag: any, props: object, ...children: any[]) => require('react').createElement(tag, props, ...children);
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: ({ children, testID }: any) => mockEl('div', { 'data-testid': testID }, children) },
  FadeInDown: { duration: () => undefined },
  useAnimatedStyle: (f: () => object) => f(),
  useDerivedValue: (f: () => unknown) => ({ value: f() }),
}));
jest.mock('react-native', () => {
  const { useEffect, useImperativeHandle } = require('react');
  const View: any = ({ children, testID, onLayout }: any) => {
    useEffect(() => { onLayout?.({ nativeEvent: { layout: { x: 0, y: 500, width: 600, height: 300 } } }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return mockEl('div', { 'data-testid': testID }, children);
  };
  const ScrollView = ({ ref, ...p }: any) => {
    useImperativeHandle(ref, () => ({ scrollTo: jest.fn(), scrollToEnd: jest.fn() }));
    return mockEl(View, p);
  };
  const Text = ({ children, onPress }: any) => mockEl('span', onPress ? { 'data-link': '', onClick: onPress } : {}, children);
  const Pressable = ({ children, testID, onLongPress }: any) => mockEl('div', { 'data-testid': testID, onContextMenu: () => onLongPress?.() }, children);
  return {
    Platform: { OS: 'ios' },
    StyleSheet: { create: (s: object) => s, absoluteFill: {} },
    Keyboard: { dismiss: () => {}, addListener: () => ({ remove: () => {} }) },
    View,
    ScrollView,
    Text,
    Pressable,
  };
});
jest.mock('@react-native-masked-view/masked-view', () => ({ __esModule: true, default: ({ children }: any) => mockEl('div', {}, children) }));
jest.mock('expo-blur', () => ({ BlurView: ({ children }: any) => children ?? null }));
jest.mock('expo-glass-effect', () => ({ GlassView: ({ children }: any) => children ?? null, isLiquidGlassAvailable: () => false }));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children }: any) => children ?? null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
jest.mock('react-native-gesture-handler', () => {
  const chain = (): any => ({
    enabled: () => chain(), activeOffsetX: () => chain(), failOffsetY: () => chain(), maxPointers: () => chain(),
    minDistance: () => chain(), maxDuration: () => chain(), maxDistance: () => chain(), onTouchesDown: () => chain(),
    onStart: () => chain(), onUpdate: () => chain(), onEnd: () => chain(), onFinalize: () => chain(),
  });
  return { Gesture: { Pan: chain }, GestureDetector: ({ children }: any) => children };
});
jest.mock('react-native-svg', () => {
  const box = ({ children }: any) => mockEl('div', {}, children);
  const shape = () => mockEl('div', {});
  return { __esModule: true, default: box, Circle: shape, Ellipse: shape, Line: shape, Path: shape, Polyline: shape, Rect: shape, Defs: box, RadialGradient: box, Stop: shape };
});
jest.mock('../src/components/androidSystemUi', () => ({ useAndroidBack: () => {} }));
jest.mock('../src/components/useKeyboardInset', () => ({ useKeyboardInset: () => ({ value: 0 }) }));
jest.mock('../src/components/PageErrorBoundary', () => ({ PageErrorBoundary: ({ children }: any) => children }));
jest.mock('../src/components/WebDialogContainer', () => ({ WebDialogContainer: ({ children, testID }: any) => mockEl('div', { 'data-testid': testID }, children) }));
jest.mock('../src/v2/FadeMask', () => ({ FadeMask: ({ children }: any) => children }));
jest.mock('../src/v2/Frame', () => ({ Frame: (p: any) => mockEl('div', { 'data-testid': 'frame' }, p.tools, p.children, p.overlay) }));
jest.mock('../src/v2/kit', () => ({
  Capsule: ({ children }: any) => mockEl('div', {}, children),
  LiveStatusRegion: ({ children, testID }: any) => mockEl('div', { 'data-testid': testID }, children),
  ScreenHeading: ({ children }: any) => mockEl('h1', {}, children),
  useLiveAnnouncement: () => ({ announce: jest.fn(), LiveRegion: null }),
  V2TextInput: (p: any) => mockEl('input', { 'data-testid': p.testID, value: p.value, readOnly: true }),
}));
jest.mock('../src/v3/Faces', () => ({ Faces: () => null }));
jest.mock('../src/v2-pages/kitExtra', () => ({ WaveBars: () => null, ChatAvatarThumb: () => null }));
jest.mock('../src/v2-pages/icons', () => ({ ...jest.requireActual('../../hostModelName'), ModelLogo: () => null, inferModelVendor: () => 'gpt', formatModelName: (x: string) => x }));
jest.mock('../src/v3/ClueFace', () => ({ COVER: '', ClueFace: () => null, ClueThumb: () => null }));
jest.mock('../src/v3/Clues', () => ({ Hand: () => null }));
jest.mock('../src/v3/ClueViewer', () => ({ ClueViewer: ({ album, index, onClose }: any) => mockEl('button', { 'data-testid': 'viewer', onClick: onClose }, `${album[index].id}/${album.length}`) }));
jest.mock('../src/v3/theme', () => ({
  MARK: '', INK: '', HEI: '', SONG: '',
  useV3: () => ({ c: { fg: '#fff', fg2: '#ccc', ln: '#333', ln2: '#555', sf: '#222', btn: '#fff', btnf: '#000' }, w: 1194, h: 834, top: 0, bottom: 0, left: 0, right: 0, tall: false, reduced: true, main: { left: 88, top: 64, width: 1106, height: 770 } }),
}));
jest.mock('../src/v3/ReaderTools', () => ({ Field: () => null }));
jest.mock('../src/v3/kit', () => {
  const React = require('react');
  const Tap = ({ testID, onPress, disabled, children, label }: any) => mockEl('button', { 'data-testid': testID, onClick: onPress, disabled }, children ?? label);
  const Text = ({ children, testID }: any) => mockEl('span', { 'data-testid': testID }, children);
  const Seg = ({ items, onChange, testID }: any) => items.map(([key, text]: [string, string]) => mockEl('button', { key, 'data-testid': `${testID}-${key}`, onClick: () => onChange(key) }, text));
  const Hold = ({ testID, hint, label, onDone, onStart, onCancel, disabled, holdMs = 900 }: any) => {
    const timer = React.useRef(null);
    return mockEl('button', {
      'data-testid': testID,
      disabled,
      onPointerDown: () => {
        if (disabled) return;
        onStart?.();
        timer.current = setTimeout(() => { timer.current = null; onDone?.(); }, holdMs);
      },
      onPointerUp: () => {
        if (timer.current) { clearTimeout(timer.current); timer.current = null; onCancel?.(); }
      },
    }, `${hint ?? ''} ${label ?? ''}`.trim());
  };
  const Panel = ({ visible, children, footer, testID }: any) => visible ? mockEl('div', { 'data-testid': testID }, children, footer) : null;
  const Dialog = ({ visible, children }: any) => visible ? mockEl('div', {}, children) : null;
  const Button = Tap;
  const Face = () => null;
  return { Tap, IconButton: Tap, TextTap: Tap, T: Text, Mark: Text, Seg, Icon: () => null, Hold, Panel, Dialog, Button, Face };
});

let root: Root;
const $ = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);

function makeTalkProps(patch: Partial<TalkProps> = {}): TalkProps {
  const messages: TalkMessage[] = [{ id: 'f1', kind: 'flow', text: '已进入「第二环」', latest: true }];
  return {
    section: 'talk',
    frame: { onSection: jest.fn(), fresh: [] } as unknown as TalkProps['frame'],
    messages,
    roles: [{ id: 'r1', name: '角色甲', avatar: { kind: 'initials', name: '甲' } }],
    hostAvatar: { kind: 'model', vendor: 'gpt' } as unknown as TalkProps['hostAvatar'],
    meAvatar: { kind: 'initials', name: '我' },
    hostModelLabel: 'GPT 6.2 Sol',
    isAdmin: true,
    hostBusy: false,
    playback: 'idle',
    onTogglePlayback: jest.fn(),
    onStopPlayback: jest.fn(),
    availableCards: [{ id: 'c1', group: '2.线索/上 10/甲组', order: 1, ratio: 0.71, backRatio: 0.71, hasBack: false, showBack: true, opened: true, seen: false, fresh: false }],
    clueIndexCards: [{ cardId: 'c1', displayName: '卡片一', groupName: '2.线索/上 10/甲组', groupDisplayName: '第一轮甲组', sourceOrder: 1, isAvailable: true, hasBack: false } as ClueCard],
    clueImage: () => null,
    groupName: () => '第一轮甲组',
    onFlipClue: jest.fn(),
    onToggleClueSeen: jest.fn(),
    onClueShown: jest.fn(),
    online: true,
    draft: '',
    onDraftChange: jest.fn(),
    onSend: jest.fn(),
    onOfflineSend: jest.fn(),
    attachedCardIds: [],
    onAttachCardsChange: jest.fn(),
    voiceState: 'idle',
    onMicPress: jest.fn(),
    onRequestHint: jest.fn(),
    ...patch,
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  const dom = new JSDOM('<div id="r"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true, requestAnimationFrame: (f: () => void) => setTimeout(f, 0), cancelAnimationFrame: clearTimeout });
  root = createRoot(dom.window.document.getElementById('r')!);
});

afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
});

describe('卡点阻断与强行推进（平板对话页）', () => {
  test('管理员看到差哪件事和「先不等，按住进入」；提前松手不执行，按满执行', async () => {
    const onConfirm = jest.fn();
    await act(async () => root.render(
      <Talk
        {...makeTalkProps({
          isAdmin: true,
          advanceProposal: {
            scope: 's1|p1|1',
            phaseName: '第二环',
            holdMs: 900,
            onConfirm,
            onDismiss: jest.fn(),
            blocked: { count: 1, labels: ['时间线核对'], canForce: true },
          },
        })}
      />,
    ));

    expect($('chat-proposal-status')?.textContent).toContain('时间线核对');
    const holdBtn = $('proposal-confirm-btn')!;
    expect(holdBtn).not.toBeNull();
    expect(holdBtn.textContent).toContain('先不等，按住进入');
    expect(holdBtn.textContent).toContain('第二环');

    await act(async () => {
      holdBtn.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
      jest.advanceTimersByTime(400);
      holdBtn.dispatchEvent(new window.Event('pointerup', { bubbles: true }));
    });
    expect(onConfirm).not.toHaveBeenCalled();

    await act(async () => {
      holdBtn.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
      jest.advanceTimersByTime(900);
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  test('普通玩家看到差哪件事但没有推进按钮', async () => {
    await act(async () => root.render(
      <Talk
        {...makeTalkProps({
          isAdmin: false,
          advanceProposal: {
            scope: 's1|p1|1',
            phaseName: '第二环',
            holdMs: 900,
            onConfirm: jest.fn(),
            onDismiss: jest.fn(),
            blocked: { count: 1, labels: ['时间线核对'], canForce: false },
          },
        })}
      />,
    ));

    expect($('chat-proposal-status')?.textContent).toContain('时间线核对');
    expect($('proposal-confirm-btn')).toBeNull();
  });

  test('卡点完成后恢复普通推进文案', async () => {
    await act(async () => root.render(
      <Talk
        {...makeTalkProps({
          isAdmin: true,
          advanceProposal: {
            scope: 's1|p1|2',
            phaseName: '第二环',
            holdMs: 900,
            onConfirm: jest.fn(),
            onDismiss: jest.fn(),
          },
        })}
      />,
    ));

    expect($('chat-proposal-status')?.textContent).toContain('可以进');
    expect($('proposal-confirm-btn')?.textContent).toContain('按住进入');
    expect($('proposal-confirm-btn')?.textContent).not.toContain('先不等');
  });
});

describe('环节面板（Phase）卡点原因', () => {
  test('管理员与非管理员都能看到具体卡点名，非管理员没有推进按钮', async () => {
    const base = phaseProps({ checkpoints: 1, checkpointLabels: ['时间线核对'] } as Partial<PhaseProps>);
    await act(async () => root.render(<Phase {...base} isAdmin />));
    expect($('phase-checkpoint-hint')?.textContent).toContain('时间线核对');

    await act(async () => root.render(<Phase {...base} isAdmin={false} primary={null} />));
    expect($('phase-checkpoint-hint')?.textContent).toContain('时间线核对');
    expect($('phase-hold-dial')).toBeNull();
  });
});

describe('本环指引与新增线索组', () => {
  test('对话页显示本环 hint 和服务端新增组，无新增时不显示线索组块', async () => {
    await act(async () => root.render(
      <Talk
        {...makeTalkProps({
          phaseHint: '先浏览本轮新线索再讨论',
          phaseNewGroups: [{ groupName: '2.线索/上 10/甲组', displayName: '第一轮甲组', cardCount: 1 }],
        })}
      />,
    ));
    expect($('talk-phase-hint')?.textContent).toContain('先浏览本轮新线索再讨论');
    expect($('talk-group-2.线索/上 10/甲组')?.textContent).toBe('第一轮甲组');

    await act(async () => { $('talk-group-2.线索/上 10/甲组')!.click(); });
    expect($('viewer')?.textContent).toContain('c1/1');

    await act(async () => root.render(
      <Talk
        {...makeTalkProps({
          phaseHint: '整理已知信息',
          phaseNewGroups: [],
        })}
      />,
    ));
    expect($('talk-phase-hint')?.textContent).toContain('整理已知信息');
    expect($('talk-group-2.线索/上 10/甲组')).toBeNull();
  });

  test('parseTableUi 对缺少新字段的旧数据安全回退为空数组', () => {
    const parsed = parseTableUi({
      sessionId: 's1',
      phaseId: 'p1',
      phaseTitle: '第一环',
      phaseIndex: 1,
      phaseCount: 2,
      remainingCheckpoints: 1,
    });
    expect(parsed.remainingCheckpointLabels).toEqual([]);
    expect(parsed.phaseNewClueGroups).toEqual([]);
  });
});
