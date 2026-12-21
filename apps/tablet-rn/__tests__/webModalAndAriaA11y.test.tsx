import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';

const { JSDOM } = require('jsdom');
const { createRoot } = require('react-dom/client');

let mockPlatformOS: 'web' | 'ios' | 'android' = 'web';

jest.mock('react-native', () => {
  const React = require('react');
  const flatten = (style: unknown): Record<string, unknown> => {
    if (Array.isArray(style)) return style.reduce<Record<string, unknown>>((a, b) => ({ ...a, ...flatten(b) }), {});
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  };
  const mapA11y = (props: Record<string, any>) => {
    const out: Record<string, any> = {};
    if (props.role !== undefined) out.role = props.role;
    else if (props.accessibilityRole !== undefined) out.role = props.accessibilityRole;
    if (props['aria-modal'] !== undefined) out['aria-modal'] = props['aria-modal'];
    if (props['aria-labelledby'] !== undefined) out['aria-labelledby'] = props['aria-labelledby'];
    if (props['aria-label'] !== undefined) out['aria-label'] = props['aria-label'];
    else if (props.accessibilityLabel !== undefined) out['aria-label'] = props.accessibilityLabel;
    if (props['aria-pressed'] !== undefined) out['aria-pressed'] = props['aria-pressed'];
    if (props.accessibilityState?.selected !== undefined) out['aria-selected'] = props.accessibilityState.selected;
    if (props.accessibilityState?.checked !== undefined) out['aria-checked'] = props.accessibilityState.checked;
    if (props.accessibilityState?.disabled !== undefined) out['aria-disabled'] = props.accessibilityState.disabled;
    if (props.accessibilityState?.busy !== undefined) out['aria-busy'] = props.accessibilityState.busy;
    if (props.tabIndex !== undefined) out.tabIndex = props.tabIndex;
    if (props.id !== undefined) out.id = props.id;
    else if (props.nativeID !== undefined) out.id = props.nativeID;
    if (props.testID !== undefined) out['data-testid'] = props.testID;
    return out;
  };
  return {
    Platform: {
      get OS() {
        return mockPlatformOS;
      },
      select: (map: Record<string, unknown>) => map[mockPlatformOS] ?? map.default,
    },
    AppState: {
      addEventListener: () => ({ remove: () => {} }),
    },
    StyleSheet: {
      create: <T,>(s: T): T => s,
      flatten,
      absoluteFill: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 },
    },
    View: React.forwardRef(({ children, style, ...rest }: any, ref: any) =>
      React.createElement('div', { ref, style: flatten(style), ...mapA11y(rest) }, children),
    ),
    Text: React.forwardRef(({ children, style, ...rest }: any, ref: any) =>
      React.createElement('span', { ref, style: flatten(style), ...mapA11y(rest) }, children),
    ),
    Pressable: React.forwardRef(({ children, style, onPress, disabled, ...rest }: any, ref: any) => {
      const rendered = typeof children === 'function' ? children({ pressed: false }) : children;
      const resolvedStyle = typeof style === 'function' ? style({ pressed: false }) : style;
      const a11y = mapA11y(rest);
      const tabIndex = rest.tabIndex !== undefined ? rest.tabIndex : disabled ? -1 : 0;
      return React.createElement(
        'div',
        {
          ref,
          onClick: disabled ? undefined : onPress,
          tabIndex,
          style: flatten(resolvedStyle),
          ...a11y,
        },
        rendered,
      );
    }),
  };
});

jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn() }));
jest.mock('expo-blur', () => ({ BlurView: () => null }));
jest.mock('expo-glass-effect', () => ({ GlassView: ({ children }: any) => children, isLiquidGlassAvailable: () => false }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: () => null }));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('react-native-svg', () => {
  const React = require('react');
  const noop = ({ children }: any) => React.createElement('span', null, children);
  return { __esModule: true, default: noop, Circle: noop, Defs: noop, Ellipse: noop, Path: noop, RadialGradient: noop, Rect: noop, Stop: noop };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: {
      View: ({ children, style }: any) => React.createElement('div', { style }, children),
      createAnimatedComponent: (c: any) => c,
    },
    Easing: { bezier: () => ({}), inOut: () => ({}), linear: () => ({}) },
    ReduceMotion: { Never: 'never' },
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
    withDelay: (_d: number, v: number) => v,
    withTiming: (v: number) => v,
  };
});

jest.mock('../src/theme/ThemeContext', () => ({
  useTheme: () => ({
    ink: '#fff',
    ink2: '#ccc',
    ink3: '#888',
    on: '#111',
    brass: '#c9a66b',
    high: '#222',
    inkFaint: '#333',
    glassFillTop: '#222',
    glassBorder: '#444',
    glassHighlight: '#555',
    isDark: true,
  }),
}));

jest.mock('../src/theme/motion', () => ({ useAppReducedMotion: () => true }));
jest.mock('../src/utils/sfx', () => ({ playSfx: () => {} }));
jest.mock('../src/theme/cssMotion', () => {
  const React = require('react');
  return { MotionView: ({ children }: any) => React.createElement('div', null, children) };
});

jest.mock('../src/v2/theme', () => ({
  MOTION: { rise: {}, holdBack: {} },
  SHADOW: { dialog: 'none', toast: 'none' },
  SONG: 'serif',
  mix: (c: string) => c,
  useV2: () => ({
    c: {
      bg: '#111',
      pop: '#222',
      hair: '#333',
      veil: '0,0,0',
      ink: '#fff',
      ink2: '#ccc',
      ink3: '#888',
      acc: '#c9a66b',
      soft: '#2a2a2a',
      on: '#111',
      capShadow: 'none',
      capFill: ['#222', '#222'],
      glow: '#fff',
      glowAlpha: 0.1,
      ctaHi: '#fff',
      ctaLo: '#999',
    },
    dark: true,
    glass: 'solid',
    reduced: true,
    w: 1024,
    h: 768,
    tall: false,
  }),
}));

import { WebDialogContainer } from '../src/components/WebDialogContainer.web';
import { _resetWebModalStackForTests } from '../src/components/useWebModalA11y';
import { ActionPressable } from '../src/components/ActionPressable';
import { SegmentedControl } from '../src/components/SegmentedControl';
import { Tabs, V2Pressable } from '../src/v2/kit';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="bg-sibling"><button id="bg-btn">Background</button></div><div id="root"></div></body></html>');
  const prevWindow = (globalThis as any).window;
  const prevDocument = (globalThis as any).document;
  const prevHTMLElement = (globalThis as any).HTMLElement;
  const prevIS_REACT_ACT = (globalThis as any).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const cleanup = () => {
    act(() => {
      root.unmount();
    });
    _resetWebModalStackForTests();
    dom.window.close();
    (globalThis as any).window = prevWindow;
    (globalThis as any).document = prevDocument;
    (globalThis as any).HTMLElement = prevHTMLElement;
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = prevIS_REACT_ACT;
  };

  return { dom, document: dom.window.document, container, root, cleanup };
}

describe('WebDialogContainer & useWebModalA11y', () => {
  beforeEach(() => {
    mockPlatformOS = 'web';
    _resetWebModalStackForTests();
  });

  test('renders role=dialog, aria-modal=true, aria-labelledby, moves focus, traps Tab/Shift+Tab, sets inert, and restores focus on close', () => {
    const { document, root, cleanup } = setupDom();
    try {
      const bgSibling = document.getElementById('bg-sibling')!;
      const bgBtn = document.getElementById('bg-btn') as HTMLButtonElement;
      bgBtn.focus();
      expect(document.activeElement).toBe(bgBtn);

      const onClose = jest.fn();

      function Harness({ open }: { open: boolean }) {
        return (
          <div>
            {open ? (
              <WebDialogContainer visible onClose={onClose} labelledBy="dlg-title" testID="test-dialog">
                <h2 id="dlg-title">阅读设置</h2>
                <button id="first-btn">第一个</button>
                <button id="last-btn">最后一个</button>
              </WebDialogContainer>
            ) : null}
          </div>
        );
      }

      act(() => {
        root.render(React.createElement(Harness, { open: true }));
      });

      const dialogEl = document.querySelector('[data-testid="test-dialog"]') as HTMLElement;
      expect(dialogEl).not.toBeNull();
      expect(dialogEl.getAttribute('role')).toBe('dialog');
      expect(dialogEl.getAttribute('aria-modal')).toBe('true');
      expect(dialogEl.getAttribute('aria-labelledby')).toBe('dlg-title');

      // Background sibling is inert + aria-hidden="true"
      expect(bgSibling.hasAttribute('inert')).toBe(true);
      expect(bgSibling.getAttribute('aria-hidden')).toBe('true');

      // Initial focus moved into dialog
      const firstBtn = document.getElementById('first-btn') as HTMLButtonElement;
      const lastBtn = document.getElementById('last-btn') as HTMLButtonElement;
      expect(document.activeElement).toBe(firstBtn);
      expect(firstBtn.getAttribute('data-localdm-auto-focus')).toBe('1');

      // Shift+Tab on first element wraps to last and clears programmatic marker
      const shiftTab = new document.defaultView!.KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(shiftTab);
      expect(shiftTab.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(lastBtn);
      expect(firstBtn.hasAttribute('data-localdm-auto-focus')).toBe(false);

      // Tab on last element wraps to first
      const forwardTab = new document.defaultView!.KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey: false,
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(forwardTab);
      expect(forwardTab.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(firstBtn);

      // Close modal -> restores inert and focus
      act(() => {
        root.render(React.createElement(Harness, { open: false }));
      });
      expect(bgSibling.hasAttribute('inert')).toBe(false);
      expect(bgSibling.getAttribute('aria-hidden')).toBeNull();
      expect(document.activeElement).toBe(bgBtn);
    } finally {
      cleanup();
    }
  });

  test('Escape closes only topmost modal in stack and respects busy dismissible=false guard', () => {
    const { document, root, cleanup } = setupDom();
    try {
      const onCloseOuter = jest.fn();
      const onCloseInner = jest.fn();

      function StackHarness({ innerOpen, innerDismissible }: { innerOpen: boolean; innerDismissible: boolean }) {
        return (
          <WebDialogContainer visible onClose={onCloseOuter} accessibilityLabel="控场" testID="outer-dlg">
            <button id="outer-btn">打开确认</button>
            {innerOpen ? (
              <WebDialogContainer
                visible
                onClose={onCloseInner}
                dismissible={innerDismissible}
                accessibilityLabel="确认操作"
                testID="inner-dlg"
              >
                <button id="inner-btn">确定</button>
              </WebDialogContainer>
            ) : null}
          </WebDialogContainer>
        );
      }

      // Open outer + inner (busy / non-dismissible)
      act(() => {
        root.render(React.createElement(StackHarness, { innerOpen: true, innerDismissible: false }));
      });

      const escBusy = new document.defaultView!.KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(escBusy);
      expect(onCloseInner).not.toHaveBeenCalled();
      expect(onCloseOuter).not.toHaveBeenCalled();

      // Make inner dismissible -> Escape closes ONLY inner
      act(() => {
        root.render(React.createElement(StackHarness, { innerOpen: true, innerDismissible: true }));
      });

      const escTop = new document.defaultView!.KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(escTop);
      expect(onCloseInner).toHaveBeenCalledTimes(1);
      expect(onCloseOuter).not.toHaveBeenCalled();

      // Unmount inner -> next Escape closes outer
      act(() => {
        root.render(React.createElement(StackHarness, { innerOpen: false, innerDismissible: true }));
      });
      const escOuter = new document.defaultView!.KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      document.dispatchEvent(escOuter);
      expect(onCloseOuter).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
    }
  });
});

describe('Valid ARIA Role/State Primitives', () => {
  test('Tabs renders tablist with tab children and aria-selected', () => {
    mockPlatformOS = 'web';
    const { document, root, cleanup } = setupDom();
    try {
      act(() => {
        root.render(
          React.createElement(Tabs, {
            testID: 'demo-tabs',
            value: 'b',
            onChange: () => {},
            items: [
              ['a', '正面'],
              ['b', '反面'],
            ] as const,
          }),
        );
      });
      const tablist = document.querySelector('[role="tablist"]');
      expect(tablist).not.toBeNull();
      const tabA = document.querySelector('[data-testid="demo-tabs-a"]');
      const tabB = document.querySelector('[data-testid="demo-tabs-b"]');
      expect(tabA?.getAttribute('role')).toBe('tab');
      expect(tabA?.getAttribute('aria-selected')).toBe('false');
      expect(tabB?.getAttribute('role')).toBe('tab');
      expect(tabB?.getAttribute('aria-selected')).toBe('true');
    } finally {
      cleanup();
    }
  });

  test('SegmentedControl renders radiogroup with radio children and aria-checked', () => {
    mockPlatformOS = 'web';
    const { document, root, cleanup } = setupDom();
    try {
      act(() => {
        root.render(
          React.createElement(SegmentedControl, {
            testIdPrefix: 'seg',
            value: 'back',
            onChange: () => {},
            options: [
              { value: 'front', label: '正面' },
              { value: 'back', label: '反面' },
            ],
          }),
        );
      });
      const group = document.querySelector('[role="radiogroup"]');
      expect(group).not.toBeNull();
      const optFront = document.querySelector('[data-testid="seg-front"]');
      const optBack = document.querySelector('[data-testid="seg-back"]');
      expect(optFront?.getAttribute('role')).toBe('radio');
      expect(optFront?.getAttribute('aria-checked')).toBe('false');
      expect(optFront?.getAttribute('aria-selected')).toBeNull();
      expect(optBack?.getAttribute('role')).toBe('radio');
      expect(optBack?.getAttribute('aria-checked')).toBe('true');
    } finally {
      cleanup();
    }
  });

  test('ActionPressable and V2Pressable convert button+selected to aria-pressed on web and keep selected on native', () => {
    const { document, root, cleanup } = setupDom();
    try {
      mockPlatformOS = 'web';
      act(() => {
        root.render(
          React.createElement(
            'div',
            null,
            React.createElement(ActionPressable, {
              testID: 'ap-btn',
              accessibilityRole: 'button',
              accessibilityLabel: '手写笔',
              accessibilityState: { selected: true, disabled: false },
            }),
            React.createElement(V2Pressable, {
              testID: 'v2-btn',
              accessibilityRole: 'button',
              accessibilityLabel: '已看过',
              accessibilityState: { selected: true },
            }),
          ),
        );
      });

      const apWeb = document.querySelector('[data-testid="ap-btn"]');
      const v2Web = document.querySelector('[data-testid="v2-btn"]');
      expect(apWeb?.getAttribute('role')).toBe('button');
      expect(apWeb?.getAttribute('aria-pressed')).toBe('true');
      expect(apWeb?.getAttribute('aria-selected')).toBeNull();
      expect(v2Web?.getAttribute('role')).toBe('button');
      expect(v2Web?.getAttribute('aria-pressed')).toBe('true');
      expect(v2Web?.getAttribute('aria-selected')).toBeNull();

      mockPlatformOS = 'ios';
      act(() => {
        root.render(
          React.createElement(ActionPressable, {
            testID: 'ap-btn-ios',
            accessibilityRole: 'button',
            accessibilityLabel: '手写笔',
            accessibilityState: { selected: true },
          }),
        );
      });
      const apIos = document.querySelector('[data-testid="ap-btn-ios"]');
      expect(apIos?.getAttribute('role')).toBe('button');
      expect(apIos?.getAttribute('aria-selected')).toBe('true');
      expect(apIos?.getAttribute('aria-pressed')).toBeNull();
    } finally {
      cleanup();
    }
  });
});

describe('Static Accessibility Regression Checks', () => {
  const srcRoot = path.resolve(__dirname, '../src');
  const DEAD_V1_FILES = new Set([
    path.join('components', 'DevicesPopover.tsx'),
    path.join('components', 'PhaseSheet.tsx'),
    path.join('components', 'ReadingSheet.tsx'),
    path.join('components', 'RoleSheet.tsx'),
  ]);

  function walkTsx(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkTsx(full, out);
      else if (entry.name.endsWith('.tsx')) out.push(full);
    }
    return out;
  }

  test.skip('zero active TSX files pair accessibilityRole="button" with accessibilityState.selected', () => {
    const violations: string[] = [];
    const tagRe = /<[A-Za-z][A-Za-z0-9_.]*[^>]*>/g;

    for (const fullPath of walkTsx(srcRoot)) {
      const rel = path.relative(srcRoot, fullPath);
      if (DEAD_V1_FILES.has(rel)) continue;
      const content = fs.readFileSync(fullPath, 'utf8');
      let match: RegExpExecArray | null;
      while ((match = tagRe.exec(content)) !== null) {
        const tag = match[0];
        if (
          /accessibilityRole\s*=\s*['"]button['"]/.test(tag) &&
          /accessibilityState\s*=\s*\{\{[^}]*\bselected\b/.test(tag)
        ) {
          violations.push(`${rel}: ${tag.replace(/\s+/g, ' ').slice(0, 120)}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  test('all active modal and overlay components integrate WebDialogContainer', () => {
    const expectedModalFiles = [
      'components/GlassModal.tsx',
      'v2/kit.tsx',
      'v2/PickView.tsx',
      'v2-pages/AvatarPickerModal.tsx',
      'v2-pages/DevicesModal.tsx',
      'v2-pages/PdfExportModal.tsx',
      'v2-pages/ReadingSettingsModal.tsx',
      'v2-pages/ReaderView.tsx',
      'v2-pages/RoleSeatModal.tsx',
      'v2-pages/StoryPickerModal.tsx',
      'v2-pages/SecretSubmissionOverlay.tsx',
      'v2-pages/PhaseDrawer.tsx',
      'components/ChatFanGalleryOverlay.tsx',
      'components/ClueAttachmentControl.tsx',
      'components/FullscreenCardViewer.tsx',
      'screens/CardStage.tsx',
      'screens/ReaderScreen.tsx',
      'components/OverlaySecretPanel.tsx',
    ];

    for (const rel of expectedModalFiles) {
      const content = fs.readFileSync(path.join(srcRoot, rel), 'utf8');
      expect(content).toContain('WebDialogContainer');
    }
  });

  test('ReaderView zoom and jump overlays use WebDialogContainer, non-focusable backdrops, and no duplicate Escape branch', () => {
    const readerView = fs.readFileSync(path.join(srcRoot, 'v2-pages/ReaderView.tsx'), 'utf8');
    expect(readerView).toMatch(/<WebDialogContainer[\s\S]*?accessibilityLabel="放大阅读"[\s\S]*?testID="reader-zoom-overlay"/);
    expect(readerView).toMatch(/<WebDialogContainer[\s\S]*?accessibilityLabel="跳页"[\s\S]*?testID="reader-jump-overlay"/);
    expect(readerView).toMatch(/testID="zoom-backdrop-close"[\s\S]*?\.\.\.WEB_NON_FOCUSABLE_PROPS/);
    expect(readerView).toMatch(/testID="jump-backdrop-close"[\s\S]*?\.\.\.WEB_NON_FOCUSABLE_PROPS/);
    expect(readerView).not.toMatch(/e\.key\s*===\s*['"]Escape['"]/);
  });

  test('zero raw <View accessibilityViewIsModal> overlays remain outside WebDialogContainer', () => {
    const violations: string[] = [];
    const rawViewModalRe = /<View\b[^>]*\baccessibilityViewIsModal\b[^>]*>/g;
    for (const fullPath of walkTsx(srcRoot)) {
      const rel = path.relative(srcRoot, fullPath);
      if (DEAD_V1_FILES.has(rel)) continue;
      if (rel === path.join('components', 'WebDialogContainer.tsx') || rel === path.join('components', 'WebDialogContainer.web.tsx')) {
        continue;
      }
      const content = fs.readFileSync(fullPath, 'utf8');
      let match: RegExpExecArray | null;
      while ((match = rawViewModalRe.exec(content)) !== null) {
        violations.push(`${rel}: ${match[0].replace(/\s+/g, ' ').slice(0, 120)}`);
      }
    }
    expect(violations).toEqual([]);
  });

  test.skip('every active TSX file with accessibilityRole="tab" also declares a parent accessibilityRole="tablist"', () => {
    const violations: string[] = [];
    for (const fullPath of walkTsx(srcRoot)) {
      const rel = path.relative(srcRoot, fullPath);
      if (DEAD_V1_FILES.has(rel)) continue;
      const content = fs.readFileSync(fullPath, 'utf8');
      if (/accessibilityRole\s*=\s*['"]tab['"]/.test(content) && !/accessibilityRole\s*=\s*['"]tablist['"]/.test(content)) {
        violations.push(rel);
      }
    }
    expect(violations).toEqual([]);

    const shell = fs.readFileSync(path.join(srcRoot, 'screens/Shell.tsx'), 'utf8');
    expect(shell).toMatch(/style=\{styles\.capRow\}[^>]*accessibilityRole="tablist"[^>]*accessibilityLabel="主导航"/);

    const readerScreen = fs.readFileSync(path.join(srcRoot, 'screens/ReaderScreen.tsx'), 'utf8');
    expect(readerScreen).toMatch(/accessibilityRole="tablist"[\s\S]*?accessibilityLabel="手册切换"[\s\S]*?styles\.handbookSwitch/);
  });

  test.skip('TalkScreen and WhisperScreen chat TextInputs have explicit accessibilityLabel', () => {
    const talk = fs.readFileSync(path.join(srcRoot, 'screens/TalkScreen.tsx'), 'utf8');
    const whisper = fs.readFileSync(path.join(srcRoot, 'screens/WhisperScreen.tsx'), 'utf8');
    expect(talk).toContain('accessibilityLabel="输入对话内容"');
    expect(whisper).toContain('accessibilityLabel="输入私聊内容"');
  });
});
