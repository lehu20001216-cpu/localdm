import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { Platform } from 'react-native';
import { AndroidBackRegistry } from '../src/data/androidBackRegistry';
import { androidRolePdfHtml, prepareAndroidRolePdf } from '../src/data/androidRolePdf';
import {
  AppleSpeechBridge,
  getNativeAppleSpeechModule,
  getNativeImageViewerModule,
  getNativePencilKitModule,
  getNativeRolePdfModule,
  isNativeAppleSpeechAvailable,
  isNativeImageViewerAvailable,
  isNativePencilKitAvailable,
  isNativeRolePdfAvailable,
  PencilKitBridge,
} from '../src/data/nativeBridge';
import { useV2, V2Provider } from '../src/v2/theme';

const { createRoot } = require('react-dom/client');

let mockWindowDimensions = { width: 1280, height: 800, scale: 2, fontScale: 1 };
let mockInsets = { top: 24, right: 0, bottom: 16, left: 0 };

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockWindowDimensions,
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  Easing: {
    bezier: () => () => 0,
    linear: () => 0,
    inOut: () => () => 0,
    ease: () => 0,
  },
}));

describe('Android tablet parity smoke invariants', () => {
  test('Platform.OS resolves to a valid Jest project platform and Platform.select dispatches cleanly', () => {
    expect(['android', 'ios']).toContain(Platform.OS);
    const selected = Platform.select({
      android: 'android-runtime',
      ios: 'ios-runtime',
      default: 'other-runtime',
    });
    expect(selected).toBe(Platform.OS === 'android' ? 'android-runtime' : 'ios-runtime');
  });

  test('AndroidBackRegistry dispatches by descending priority, LIFO within equal priority, and falls through on false', () => {
    const registry = new AndroidBackRegistry();
    expect(registry.dispatch()).toBe(false);

    const calls: string[] = [];
    const removeRoot = registry.add(0, () => {
      calls.push('root');
      return true;
    });
    const removeDrawer = registry.add(70, () => {
      calls.push('drawer');
      return true;
    });
    const removePassThrough = registry.add(100, () => {
      calls.push('modal-passthrough');
      return false;
    });
    const removeTopModal = registry.add(100, () => {
      calls.push('modal-top');
      return true;
    });

    expect(registry.dispatch()).toBe(true);
    expect(calls).toEqual(['modal-top']);

    calls.length = 0;
    removeTopModal();
    expect(registry.dispatch()).toBe(true);
    expect(calls).toEqual(['modal-passthrough', 'drawer']);

    calls.length = 0;
    removePassThrough();
    removeDrawer();
    expect(registry.dispatch()).toBe(true);
    expect(calls).toEqual(['root']);

    removeRoot();
    expect(registry.dispatch()).toBe(false);
  });

  test('nativeBridge safely returns null/false and resolves without throwing on Android', async () => {
    const originalOs = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    try {
      expect(getNativePencilKitModule()).toBeNull();
      expect(getNativeRolePdfModule()).toBeNull();
      expect(getNativeImageViewerModule()).toBeNull();
      expect(getNativeAppleSpeechModule()).toBeNull();

      expect(isNativePencilKitAvailable()).toBe(false);
      expect(isNativeRolePdfAvailable()).toBe(false);
      expect(isNativeImageViewerAvailable()).toBe(false);
      expect(isNativeAppleSpeechAvailable()).toBe(false);

      await expect(AppleSpeechBridge.isAvailable()).resolves.toBe(false);
      await expect(AppleSpeechBridge.prepare(['zh-CN'])).resolves.toBeNull();
      await expect(AppleSpeechBridge.transcribeFile('file:///voice.wav', 'zh-CN')).resolves.toBeNull();
      await expect(AppleSpeechBridge.transcribeBase64('AQID', 16000, 'zh-CN')).resolves.toBeNull();

      await expect(PencilKitBridge.setToolPickerVisible(true)).resolves.toBeUndefined();
      await expect(PencilKitBridge.undo('p1')).resolves.toBeUndefined();
      await expect(PencilKitBridge.redo('p1')).resolves.toBeUndefined();
      await expect(PencilKitBridge.clearPage('s1', 'r1', 'p1')).resolves.toBeUndefined();
      await expect(PencilKitBridge.clearSession('s1')).resolves.toBeUndefined();
      await expect(PencilKitBridge.preloadImages(['http://127.0.0.1/img.png'])).resolves.toBeUndefined();
      await expect(PencilKitBridge.preloadDrawings('s1', 'r1', ['p1'])).resolves.toBeUndefined();
      await expect(PencilKitBridge.resetZoom('p1')).resolves.toBeUndefined();
    } finally {
      Object.defineProperty(Platform, 'OS', { value: originalOs, configurable: true });
    }
  });

  test('androidRolePdfHtml generates ordered pages with normalized SVG ink overlay and validates page count', async () => {
    const pages = [
      {
        contentType: 'image/png',
        base64: 'AAAA',
        strokes: [
          { tool: 'pen' as const, color: '#121715', width: 0.005, points: [{ x: 0.1, y: 0.2 }, { x: 0.8, y: 0.9 }] },
          { tool: 'highlighter' as const, color: 'rgba(196, 149, 69, 0.35)', width: 0.02, points: [{ x: 0.5, y: 0.5 }] },
        ],
      },
      { contentType: 'image/jpeg', base64: 'BBBB' },
    ];

    const html = androidRolePdfHtml(pages);
    expect(html).toContain('<!doctype html>');
    expect(html.match(/class="page"/g)).toHaveLength(2);
    expect(html.indexOf('data:image/png;base64,AAAA')).toBeLessThan(html.indexOf('data:image/jpeg;base64,BBBB'));
    expect(html.match(/<svg /g)).toHaveLength(1);
    expect(html).toContain('0.1,0.2 0.8,0.9');
    expect(html).toContain('<circle cx="0.5" cy="0.5"');

    const discard = jest.fn();
    await expect(
      prepareAndroidRolePdf(pages, async () => ({ uri: 'file:///role.pdf', numberOfPages: 2 }), discard),
    ).resolves.toBe('file:///role.pdf');
    expect(discard).not.toHaveBeenCalled();

    await expect(
      prepareAndroidRolePdf(pages, async () => ({ uri: 'file:///bad.pdf', numberOfPages: 1 }), discard),
    ).rejects.toThrow('PDF 页数不一致');
    expect(discard).toHaveBeenCalledWith('file:///bad.pdf');
  });

  test.each([
    { label: 'landscape 1280x800', width: 1280, height: 800, expectedTall: false, expectedScale: 800 / 834 },
    { label: 'portrait 800x1280', width: 800, height: 1280, expectedTall: true, expectedScale: 800 / 834 },
  ])('useV2 computes expected 16:10 Android tablet scaling for $label', ({ width, height, expectedTall, expectedScale }) => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;

    Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    mockInsets = { top: 24, right: 0, bottom: 16, left: 0 };
    mockWindowDimensions = { width, height, scale: 2, fontScale: 1 };

    let captured: ReturnType<typeof useV2> | null = null;
    function Probe() {
      captured = useV2();
      return null;
    }

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    try {
      act(() => {
        root.render(
          <V2Provider dark glass="regular" reduced={false}>
            <Probe />
          </V2Provider>,
        );
      });

      expect(captured).not.toBeNull();
      expect(captured!.w).toBe(width);
      expect(captured!.h).toBe(height);
      expect(captured!.tall).toBe(expectedTall);
      expect(captured!.s).toBeCloseTo(expectedScale, 6);
      expect(captured!.s).toBeGreaterThanOrEqual(0.6);
      expect(captured!.s).toBeLessThanOrEqual(1.25);
      expect(captured!.dt).toBe(12);
      expect(captured!.db).toBe(8);
    } finally {
      act(() => {
        root.unmount();
      });
      dom.window.close();
      Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true });
      Object.defineProperty(globalThis, 'document', { value: prevDocument, configurable: true });
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  });
});
