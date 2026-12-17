import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { parseCatalog, type ClueCard, type ClueGroupMeta } from '../src/data/models';
import { orderCards } from '../src/screens/utils/clueBindings';
import { clueGroupFlowRank, resolveClueGroupLabel, sanitizeClueGroupLabel } from '../src/utils/clueIndex';
import type { V2Clue } from '../src/v2/ClueCard';
import { CluesView } from '../src/v2/CluesView';
import { V2Provider } from '../src/v2/theme';

const { createRoot } = require('react-dom/client');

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
    GestureHandlerRootView: ({ children }: { children?: React.ReactNode }) => children ?? null,
    GestureDetector: ({ children }: { children?: React.ReactNode }) => children ?? null,
    Gesture: {
      Pan: () => chain(),
      Pinch: () => chain(),
      Tap: () => chain(),
      Simultaneous: () => ({}),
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
    withDecay: (v: any) => v,
    withRepeat: (v: any) => v,
    withDelay: (_d: any, v: any) => v,
    runOnJS: (fn: any) => fn,
    Easing: { bezier: () => (t: number) => t, linear: (t: number) => t, out: (f: any) => f, inOut: (f: any) => f },
    Extrapolation: { CLAMP: 'clamp' },
    interpolate: (v: number) => v,
  };
});
jest.mock('react-native', () => {
  const React = require('react');
  const mk = (tag: string) => ({ children, testID, onPress, accessibilityLabel, accessibilityRole }: any) =>
    React.createElement(
      tag,
      {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        role: accessibilityRole,
        onClick: onPress,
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
    AccessibilityInfo: {
      isReduceMotionEnabled: async () => false,
      addEventListener: () => ({ remove: () => {} }),
      announceForAccessibility: () => {},
    },
    Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
    View: mk('div'),
    Text: mk('span'),
    ScrollView: mk('div'),
    Pressable: mk('button'),
    TextInput: mk('input'),
  };
});

function makeCard(cardId: string, groupName: string, extra: Partial<ClueCard> = {}): ClueCard {
  return {
    cardId,
    displayName: cardId,
    groupName,
    sourceOrder: 1,
    isAvailable: true,
    hasBack: true,
    ...extra,
  };
}

describe('AI 线索分组名称清洗与游戏流程排序', () => {
  test('sanitizeClueGroupLabel 与 clueGroupFlowRank 清洗脏路径并按流程顺序排布', () => {
    expect(sanitizeClueGroupLabel('2.线索/上 15/人物线索')).toBe('第一轮人物');
    expect(sanitizeClueGroupLabel('2.线索/下 41/人物线索')).toBe('第二轮人物');
    expect(sanitizeClueGroupLabel('图')).toBe('现场图片');
    expect(sanitizeClueGroupLabel('3.解锁手机/聊天记录 (12张)')).toBe('聊天记录');

    const rawGroups = [
      '图',
      '4.实验日志/教授日记 (6张)',
      '3.解锁手机/聊天记录',
      '2.线索/下 41/人物线索',
      '2.线索/上 15/人物线索',
    ];

    for (const raw of rawGroups) {
      const cleaned = sanitizeClueGroupLabel(raw);
      expect(cleaned).not.toMatch(/[\\/／]/);
      expect(cleaned).not.toMatch(/^\d+[.\-_、]/);
      expect(cleaned.length).toBeGreaterThanOrEqual(2);
      expect(cleaned.length).toBeLessThanOrEqual(6);
    }

    expect(clueGroupFlowRank('2.线索/上 15/人物线索')).toBeLessThan(clueGroupFlowRank('2.线索/下 41/人物线索'));
    expect(clueGroupFlowRank('2.线索/下 41/人物线索')).toBeLessThan(clueGroupFlowRank('3.解锁手机/聊天记录'));
    expect(clueGroupFlowRank('3.解锁手机/聊天记录')).toBeLessThan(clueGroupFlowRank('4.实验日志/教授日记 (6张)'));
    expect(clueGroupFlowRank('4.实验日志/教授日记 (6张)')).toBeLessThan(clueGroupFlowRank('图'));
  });

  test('parseCatalog 与 orderCards 严格按服务端 sortOrder 排列，缺省时走流程兜底排序', () => {
    const parsed = parseCatalog({
      storyTitle: '测试本',
      roles: [],
      cards: [
        { cardId: 'c-img', displayName: '客厅合照', groupName: '图', groupDisplayName: '现场图片', groupSortOrder: 3, sourceOrder: 1, isAvailable: true, hasBack: false },
        { cardId: 'c-phone', displayName: '短信记录', groupName: '3.解锁手机/聊天记录', groupDisplayName: '解锁手机', groupSortOrder: 2, sourceOrder: 1, isAvailable: true, hasBack: true },
        { cardId: 'c-r2', displayName: '人物B', groupName: '2.线索/下 41/人物线索', groupDisplayName: '第二轮人物', groupSortOrder: 1, sourceOrder: 1, isAvailable: true, hasBack: true },
        { cardId: 'c-r1', displayName: '人物A', groupName: '2.线索/上 15/人物线索', groupDisplayName: '第一轮人物', groupSortOrder: 0, sourceOrder: 1, isAvailable: true, hasBack: true },
      ],
      clueGroups: [
        { rawKey: '2.线索/上 15/人物线索', displayName: '第一轮人物', sortOrder: 0 },
        { rawKey: '2.线索/下 41/人物线索', displayName: '第二轮人物', sortOrder: 1 },
        { rawKey: '3.解锁手机/聊天记录', displayName: '解锁手机', sortOrder: 2 },
        { rawKey: '图', displayName: '现场图片', sortOrder: 3 },
      ],
      claimedRoles: [],
      cardViews: {},
    });

    const ordered = orderCards(parsed.cards, parsed.clueGroups);
    expect(ordered.map(c => c.cardId)).toEqual(['c-r1', 'c-r2', 'c-phone', 'c-img']);

    // 即使服务端未给 clueGroups/sortOrder，前端兜底排序也按流程先后呈现
    const fallbackOrdered = orderCards([
      makeCard('c-img', '图'),
      makeCard('c-r2', '2.线索/下 41/人物线索'),
      makeCard('c-r1', '2.线索/上 15/人物线索'),
    ]);
    expect(fallbackOrdered.map(c => c.cardId)).toEqual(['c-r1', 'c-r2', 'c-img']);
  });

  test('CluesView 渲染清洗后的中文分组标签且绝不暴露带斜杠或原始数字前缀路径', () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const clueGroups: ClueGroupMeta[] = [
      { rawKey: '2.线索/上 15/人物线索', displayName: '第一轮人物', sortOrder: 0 },
      { rawKey: '2.线索/下 41/人物线索', displayName: '第二轮人物', sortOrder: 1 },
      { rawKey: '3.解锁手机/聊天记录', displayName: '解锁手机', sortOrder: 2 },
      { rawKey: '图', displayName: '现场图片', sortOrder: 3 },
    ];
    const cards = orderCards([
      makeCard('c-img', '图'),
      makeCard('c-phone', '3.解锁手机/聊天记录'),
      makeCard('c-r2', '2.线索/下 41/人物线索'),
      makeCard('c-r1', '2.线索/上 15/人物线索'),
    ], clueGroups);

    const clues: V2Clue[] = cards.map((card, i) => ({
      id: card.cardId,
      group: card.groupName,
      order: i + 1,
      ratio: 1.4,
      backRatio: 1.4,
      hasBack: true,
      showBack: false,
      opened: false,
      seen: false,
      fresh: false,
      bookmarked: false,
    }));
    const groups = cards.map(c => ({ key: c.groupName, paused: false }));

    const renderView = (resolver: (raw: string) => string) => {
      act(() => {
        root.render(
          <V2Provider dark={false} glass="solid" reduced>
            <CluesView
              frame={{
                fresh: [],
                availableSections: ['book', 'cards', 'talk', 'whisper'],
                onSection: () => {},
                seat: { name: '侦探', avatar: null, admin: false },
                onSeat: () => {},
                onDevices: () => {},
                phase: { number: 1, name: '搜证' },
                onPhase: () => {},
                network: 'online',
                onReconnect: () => {},
                onSettings: () => {},
              }}
              clues={clues}
              groups={groups}
              groupName={resolver}
              image={() => null}
              matches={() => true}
              layout="fan"
              onLayout={() => {}}
              onFlip={() => {}}
              onToggleSeen={() => {}}
              onShown={() => {}}
              onViewer={() => {}}
              scope="test-scope"
              openId={null}
              onOpened={() => {}}
              toast={null}
            />
          </V2Provider>,
        );
      });
    };

    // 1. 使用服务端清洗元数据渲染
    renderView(raw => resolveClueGroupLabel(raw, clueGroups));
    const textWithMeta = container.textContent ?? '';
    expect(textWithMeta).toContain('第一轮人物');
    expect(textWithMeta).toContain('第二轮人物');
    expect(textWithMeta).toContain('解锁手机');
    expect(textWithMeta).toContain('现场图片');
    expect(textWithMeta.indexOf('第一轮人物')).toBeLessThan(textWithMeta.indexOf('第二轮人物'));
    expect(textWithMeta.indexOf('第二轮人物')).toBeLessThan(textWithMeta.indexOf('解锁手机'));
    expect(textWithMeta.indexOf('解锁手机')).toBeLessThan(textWithMeta.indexOf('现场图片'));
    expect(textWithMeta).not.toContain('2.线索/');
    expect(textWithMeta).not.toContain('3.解锁手机/');

    // 2. 即使缺失服务端 displayName，前端兜底清洗也绝不渲染原始路径斜杠或数字前缀
    renderView(raw => resolveClueGroupLabel(raw));
    const textFallback = container.textContent ?? '';
    expect(textFallback).toContain('第一轮人物');
    expect(textFallback).toContain('第二轮人物');
    expect(textFallback).toContain('现场图片');
    expect(textFallback).not.toContain('/');
    expect(textFallback).not.toContain('\\');
    expect(textFallback).not.toContain('2.线索');

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });
});
