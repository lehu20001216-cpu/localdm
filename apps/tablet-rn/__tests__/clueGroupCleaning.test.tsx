import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AbstractClueFace } from '../src/components/AbstractClueFace';
import { SingleSideCardCover } from '../src/components/SingleSideCardCover';
import { parseCatalog, type ClueCard, type ClueGroupMeta } from '../src/data/models';
import { orderCards } from '../src/screens/utils/clueBindings';
import { clueGroupFlowRank, formatClueCoverNumber, matchesClue, resolveClueGroupLabel, sanitizeClueGroupLabel } from '../src/utils/clueIndex';
import { ClueFace, type V2Clue } from '../src/v2/ClueCard';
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
jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({ ink: '#EDE6DA', brass: '#C9A86A', ink3: '#998E7C' }),
}));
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
  const flatten = (s: any): Record<string, any> =>
    Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean).map(flatten)) : s && typeof s === 'object' ? s : {};
  const mk = (tag: string) => ({
    children,
    testID,
    onPress,
    accessibilityLabel,
    accessibilityRole,
    numberOfLines,
    ellipsizeMode,
    adjustsFontSizeToFit,
    minimumFontScale,
    style,
  }: any) =>
    React.createElement(
      tag,
      {
        'data-testid': testID,
        'aria-label': accessibilityLabel,
        role: accessibilityRole,
        'data-number-of-lines': numberOfLines !== undefined ? String(numberOfLines) : undefined,
        'data-ellipsize-mode': ellipsizeMode,
        'data-adjusts-font-size-to-fit': adjustsFontSizeToFit !== undefined ? String(adjustsFontSizeToFit) : undefined,
        'data-minimum-font-scale': minimumFontScale !== undefined ? String(minimumFontScale) : undefined,
        'data-style': style !== undefined ? JSON.stringify(flatten(style)) : undefined,
        onClick: onPress,
      },
      children,
    );
  return {
    Platform: { OS: 'ios', select: (obj: any) => obj.ios ?? obj.default },
    StyleSheet: {
      create: (s: any) => s,
      flatten,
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

describe('无卡背图片线索卡兜底卡背样式与防剧透', () => {
  test('formatClueCoverNumber 在 1-99 补零为两位数，超过 99 按实际数字展示', () => {
    expect(formatClueCoverNumber(1)).toBe('01');
    expect(formatClueCoverNumber(2)).toBe('02');
    expect(formatClueCoverNumber(3)).toBe('03');
    expect(formatClueCoverNumber(9)).toBe('09');
    expect(formatClueCoverNumber(41)).toBe('41');
    expect(formatClueCoverNumber(99)).toBe('99');
    expect(formatClueCoverNumber(100)).toBe('100');
    expect(formatClueCoverNumber(128)).toBe('128');
    expect(formatClueCoverNumber(0)).toBe('01');
    expect(formatClueCoverNumber(-3)).toBe('01');
  });

  test('CluesView 无卡背图片线索卡展示组内唯一序号与清洗后分组名，不暴露原始路径或剧透，并具备单行防折行排版属性', () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const rawDirtyGroup = '2.线索/下 41/人物线索';
    const clueGroups: ClueGroupMeta[] = [
      { rawKey: rawDirtyGroup, displayName: '第二轮人物', sortOrder: 0 },
    ];
    const spoilerCards: ClueCard[] = [
      makeCard('sp-1', rawDirtyGroup, {
        sourceOrder: 1,
        hasBack: false,
        displayName: '真凶林墨的带血手套',
        inspectedText: '林墨在书房暗格藏匿了凶器',
      }),
      makeCard('sp-2', rawDirtyGroup, {
        sourceOrder: 2,
        hasBack: false,
        displayName: '地下室毒药配方',
        inspectedText: '管家在红酒中投毒',
      }),
      makeCard('sp-3', rawDirtyGroup, {
        sourceOrder: 3,
        hasBack: false,
        displayName: '密室逃生暗道图',
        inspectedText: '死者生前留下的遗嘱秘密',
      }),
      makeCard('sp-105', rawDirtyGroup, {
        sourceOrder: 105,
        hasBack: false,
        displayName: '终极真相密信',
        inspectedText: '真正的幕后主使是周医生',
      }),
    ];

    const clues: V2Clue[] = spoilerCards.map(card => ({
      id: card.cardId,
      group: card.groupName,
      order: card.sourceOrder,
      ratio: 0.72,
      backRatio: 0.72,
      hasBack: false,
      showBack: false,
      opened: false,
      seen: false,
      fresh: false,
      bookmarked: false,
    }));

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
            groups={[{ key: rawDirtyGroup, paused: false }]}
            groupName={raw => resolveClueGroupLabel(raw, clueGroups)}
            image={() => null}
            matches={() => true}
            layout="fan"
            onLayout={() => {}}
            onFlip={() => {}}
            onToggleSeen={() => {}}
            onShown={() => {}}
            onViewer={() => {}}
            scope="cover-test"
            openId={null}
            onOpened={() => {}}
            toast={null}
          />
        </V2Provider>,
      );
    });

    const expectedSeqs: Record<string, string> = {
      'sp-1': '01',
      'sp-2': '02',
      'sp-3': '03',
      'sp-105': '105',
    };

    for (const [id, expectedSeq] of Object.entries(expectedSeqs)) {
      const coverEl = container.querySelector(`[data-testid="clue-cover-${id}"]`);
      const numEl = container.querySelector(`[data-testid="clue-cover-number-${id}"]`);
      const groupEl = container.querySelector(`[data-testid="clue-cover-group-${id}"]`);
      expect(coverEl).not.toBeNull();
      expect(numEl?.textContent).toBe(expectedSeq);
      expect(groupEl?.textContent).toBe('第二轮人物');

      // 序号保持单行缩放；分组标题最多两行完整显示，不缩字号
      expect(numEl?.getAttribute('data-number-of-lines')).toBe('1');
      expect(numEl?.getAttribute('data-adjusts-font-size-to-fit')).toBe('true');
      expect(groupEl?.getAttribute('data-number-of-lines')).toBe('2');
      expect(groupEl?.getAttribute('data-adjusts-font-size-to-fit')).toBeNull();
      expect(groupEl?.getAttribute('data-ellipsize-mode')).toBe('tail');

      // 统一排版属性：大号序号 + 小号分组名 + 行高与内边距
      const coverStyle = JSON.parse(coverEl!.getAttribute('data-style')!);
      const numStyle = JSON.parse(numEl!.getAttribute('data-style')!);
      const groupStyle = JSON.parse(groupEl!.getAttribute('data-style')!);
      expect(coverStyle.paddingHorizontal).toBeGreaterThan(0);
      expect(coverStyle.paddingVertical).toBeGreaterThan(0);
      expect(numStyle.fontSize).toBeGreaterThan(groupStyle.fontSize);
      expect(numStyle.lineHeight).toBeGreaterThanOrEqual(numStyle.fontSize);
      expect(groupStyle.lineHeight).toBeGreaterThanOrEqual(groupStyle.fontSize);
    }

    const fullText = container.textContent ?? '';
    // 严禁出现原始路径、斜杠或数字前缀
    expect(fullText).not.toContain('2.线索');
    expect(fullText).not.toContain('下 41');
    expect(fullText).not.toContain('/');
    expect(fullText).not.toContain('\\');

    // 严禁泄露任何线索正文/剧透字段
    for (const card of spoilerCards) {
      expect(fullText).not.toContain(card.displayName);
      if (card.inspectedText) {
        expect(fullText).not.toContain(card.inspectedText);
      }
    }
    expect(fullText).not.toContain('林墨');
    expect(fullText).not.toContain('周医生');

    // 同组 sourceOrder 冲突时仍保证组内唯一序号 01 / 02 / 03
    const duplicateOrderClues: V2Clue[] = ['dup-a', 'dup-b', 'dup-c'].map(id => ({
      id,
      group: rawDirtyGroup,
      order: 1,
      ratio: 1.4,
      backRatio: 1.4,
      hasBack: false,
      showBack: false,
      opened: false,
      seen: false,
      fresh: false,
    }));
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
            clues={duplicateOrderClues}
            groups={[{ key: rawDirtyGroup, paused: false }]}
            groupName={raw => resolveClueGroupLabel(raw, clueGroups)}
            image={() => null}
            matches={() => true}
            layout="grid"
            onLayout={() => {}}
            onFlip={() => {}}
            onToggleSeen={() => {}}
            onShown={() => {}}
            onViewer={() => {}}
            scope="dup-test"
            openId={null}
            onOpened={() => {}}
            toast={null}
          />
        </V2Provider>,
      );
    });
    expect(container.querySelector('[data-testid="clue-cover-number-dup-a"]')?.textContent).toBe('01');
    expect(container.querySelector('[data-testid="clue-cover-number-dup-b"]')?.textContent).toBe('02');
    expect(container.querySelector('[data-testid="clue-cover-number-dup-c"]')?.textContent).toBe('03');

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  test('ClueFace 与 SingleSideCardCover 在降级传入脏路径时自动前端兜底清洗且绝不泄露剧透标题', () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const dirtyRaw = '2.线索/下 41/人物线索';
    const portraitClue: V2Clue = {
      id: 'raw-portrait',
      group: dirtyRaw,
      order: 2,
      ratio: 0.68,
      backRatio: 0.68,
      hasBack: false,
      showBack: false,
      opened: false,
      seen: false,
      fresh: false,
    };
    const legacyCard = makeCard('legacy-1', dirtyRaw, {
      sourceOrder: 3,
      hasBack: false,
      displayName: '绝密剧透：张管家就是幕后黑手',
      inspectedText: '张管家亲手调换了遗嘱',
    });

    act(() => {
      root.render(
        <V2Provider dark={false} glass="solid" reduced>
          <ClueFace
            clue={portraitClue}
            side="cover"
            image={() => null}
            size="thumb"
            height={320}
            radius={12}
            groupName={dirtyRaw}
          />
          <SingleSideCardCover card={legacyCard} />
        </V2Provider>,
      );
    });

    const v2Num = container.querySelector('[data-testid="clue-cover-number-raw-portrait"]');
    const v2Group = container.querySelector('[data-testid="clue-cover-group-raw-portrait"]');
    expect(v2Num?.textContent).toBe('02');
    expect(v2Group?.textContent).toBe('第二轮人物');
    expect(v2Group?.getAttribute('data-number-of-lines')).toBe('2');
    expect(v2Group?.getAttribute('data-adjusts-font-size-to-fit')).toBeNull();
    expect(v2Group?.getAttribute('data-ellipsize-mode')).toBe('tail');

    const legacyNum = container.querySelector('[data-testid="single-side-cover-number-legacy-1"]');
    const legacyGroup = container.querySelector('[data-testid="single-side-cover-group-legacy-1"]');
    expect(legacyNum?.textContent).toBe('03');
    expect(legacyGroup?.textContent).toBe('第二轮人物');
    expect(legacyNum?.getAttribute('data-number-of-lines')).toBe('1');
    expect(legacyGroup?.getAttribute('data-number-of-lines')).toBe('2');
    expect(legacyGroup?.getAttribute('data-adjusts-font-size-to-fit')).toBeNull();
    expect(legacyGroup?.getAttribute('data-ellipsize-mode')).toBe('tail');

    const text = container.textContent ?? '';
    expect(text).not.toContain('2.线索');
    expect(text).not.toContain('下 41');
    expect(text).not.toContain('/');
    expect(text).not.toContain('\\');
    expect(text).not.toContain('绝密剧透');
    expect(text).not.toContain('张管家');

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  test('AbstractClueFace (back) 在普通、compact 与 wireframeBack 模式下展示唯一递增序号与清洗后分组名，绝不泄露 displayName 或脏路径', () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const dirtyRaw = '2.线索/下 41/人物线索';
    const cards: ClueCard[] = [
      makeCard('abs-1', dirtyRaw, {
        sourceOrder: 1,
        hasBack: false,
        groupDisplayName: '第二轮人物',
        displayName: '剧透标题：林墨隐藏的凶器',
        inspectedText: '书房暗格里的染血匕首',
      }),
      makeCard('abs-2', dirtyRaw, {
        sourceOrder: 2,
        hasBack: false,
        displayName: '剧透标题：管家调换毒药记录',
        inspectedText: '红酒杯底残留氰化物',
      }),
      makeCard('abs-3', '图', {
        sourceOrder: 3,
        hasBack: false,
        displayName: '剧透标题：密室逃生路线图',
        inspectedText: '死者生前秘密绘制',
      }),
      makeCard('abs-105', dirtyRaw, {
        sourceOrder: 105,
        hasBack: false,
        displayName: '剧透标题：终极真凶自白书',
        inspectedText: '周医生才是幕后黑手',
      }),
    ];

    act(() => {
      root.render(
        <div>
          <AbstractClueFace card={cards[0]!} back />
          <AbstractClueFace card={cards[1]!} back compact />
          <AbstractClueFace card={cards[2]!} back compact wireframeBack />
          <AbstractClueFace card={cards[3]!} back />
        </div>,
      );
    });

    const checks: Array<{ id: string; seq: string; group: string }> = [
      { id: 'abs-1', seq: '01', group: '第二轮人物' },
      { id: 'abs-2', seq: '02', group: '第二轮人物' },
      { id: 'abs-3', seq: '03', group: '现场图片' },
      { id: 'abs-105', seq: '105', group: '第二轮人物' },
    ];

    for (const item of checks) {
      const numEl = container.querySelector(`[data-testid="abstract-back-number-${item.id}"]`);
      const groupEl = container.querySelector(`[data-testid="abstract-back-group-${item.id}"]`);
      expect(numEl?.textContent).toBe(item.seq);
      expect(groupEl?.textContent).toBe(item.group);

      expect(numEl?.getAttribute('data-number-of-lines')).toBe('1');
      expect(numEl?.getAttribute('data-adjusts-font-size-to-fit')).toBe('true');
      expect(groupEl?.getAttribute('data-number-of-lines')).toBe('1');
      expect(groupEl?.getAttribute('data-adjusts-font-size-to-fit')).toBe('true');
      expect(groupEl?.getAttribute('data-ellipsize-mode')).toBe('tail');

      const numStyle = JSON.parse(numEl!.getAttribute('data-style')!);
      const groupStyle = JSON.parse(groupEl!.getAttribute('data-style')!);
      expect(numStyle.fontSize).toBeGreaterThan(groupStyle.fontSize);
      expect(numStyle.lineHeight).toBeGreaterThanOrEqual(numStyle.fontSize);
      expect(groupStyle.lineHeight).toBeGreaterThanOrEqual(groupStyle.fontSize);
    }

    const fullText = container.textContent ?? '';
    expect(fullText).not.toContain('2.线索');
    expect(fullText).not.toContain('下 41');
    expect(fullText).not.toContain('/');
    expect(fullText).not.toContain('\\');
    for (const card of cards) {
      expect(fullText).not.toContain(card.displayName);
      if (card.inspectedText) {
        expect(fullText).not.toContain(card.inspectedText);
      }
    }
    expect(fullText).not.toContain('林墨');
    expect(fullText).not.toContain('周医生');

    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  test('matchesClue 支持按 AI 清洗后的 groupDisplayName 与前端兜底清洗标签搜索（含编号组合）', () => {
    const imgCard = makeCard('s-img', '图', {
      sourceOrder: 2,
      displayName: '客厅合照',
      groupDisplayName: '现场图片',
    });
    const dirtyRoundCard = makeCard('s-r1', '2.线索/上 15/人物线索', {
      sourceOrder: 5,
      displayName: '书房便签',
    });
    const aiNamedCard = makeCard('s-phone', '3.解锁手机/聊天记录', {
      sourceOrder: 1,
      displayName: '凌晨短信',
      groupDisplayName: '解锁手机',
    });

    expect(matchesClue(imgCard, '现场图片', false)).toBe(true);
    expect(matchesClue(imgCard, '现场图片 2', false)).toBe(true);
    expect(matchesClue(imgCard, '现场图片2号', false)).toBe(true);
    expect(matchesClue(dirtyRoundCard, '第一轮人物', false)).toBe(true);
    expect(matchesClue(dirtyRoundCard, '第一轮人物5', false)).toBe(true);
    expect(matchesClue(aiNamedCard, '解锁手机', false)).toBe(true);
    expect(matchesClue(aiNamedCard, '聊天记录', false)).toBe(true);
    expect(matchesClue(aiNamedCard, '不存在的组', false)).toBe(false);
  });
});
