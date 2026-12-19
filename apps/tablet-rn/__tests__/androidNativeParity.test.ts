import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { Platform } from 'react-native';
import { computeContainedPageRect, computeCoveredPageRect } from '../src/data/inkGeometry';
import { ReaderNotes, type InkStroke } from '../src/data/readerNotes';
import { TabletApi } from '../src/data/api';
import type { AppState } from '../src/data/appState';
import type { PcmRecorder } from '../src/data/pcmRecorderTypes';
import { androidRolePdfHtml, prepareAndroidRolePdf } from '../src/data/androidRolePdf';

const { createRoot } = require('react-dom/client');

const MODULES_DIR = path.resolve(__dirname, '../modules');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  (global as any).window = dom.window;
  (global as any).document = dom.window.document;
  return dom;
}

describe('Stream 1: Android native modules & Expo autolinking parity', () => {
  test('all 5 modules have expected Android/Apple platform scoping and localdm-metrics Android artifacts', () => {
    const entries = fs.readdirSync(MODULES_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    expect(entries).toEqual([
      'localdm-apple-speech',
      'localdm-image-viewer',
      'localdm-metrics',
      'localdm-pencil-kit',
      'localdm-role-pdf-export',
    ]);

    const metricsConfig = JSON.parse(
      fs.readFileSync(path.join(MODULES_DIR, 'localdm-metrics/expo-module.config.json'), 'utf8'),
    );
    expect(metricsConfig.platforms).toEqual(['apple', 'android']);
    expect(metricsConfig.android?.modules).toEqual(['com.localdm.metrics.LocalDmMetricsModule']);

    const gradle = fs.readFileSync(path.join(MODULES_DIR, 'localdm-metrics/android/build.gradle'), 'utf8');
    expect(gradle).toContain("id 'com.android.library'");
    expect(gradle).toContain("id 'expo-module-gradle-plugin'");
    expect(gradle).toContain('namespace "com.localdm.metrics"');

    const kotlin = fs.readFileSync(
      path.join(MODULES_DIR, 'localdm-metrics/android/src/main/java/com/localdm/metrics/LocalDmMetricsModule.kt'),
      'utf8',
    );
    expect(kotlin).toContain('Name("LocalDmMetrics")');
    expect(kotlin).toContain('Constant("model")');
    expect(kotlin).toContain('Constant("build")');
    expect(kotlin).toContain('Constant("runtime")');

    for (const appleOnly of [
      'localdm-apple-speech',
      'localdm-image-viewer',
      'localdm-pencil-kit',
      'localdm-role-pdf-export',
    ]) {
      const cfg = JSON.parse(
        fs.readFileSync(path.join(MODULES_DIR, appleOnly, 'expo-module.config.json'), 'utf8'),
      );
      expect(cfg.platforms).toEqual(['apple']);
      expect(cfg.android).toBeUndefined();
      expect(fs.existsSync(path.join(MODULES_DIR, appleOnly, 'android'))).toBe(false);
    }
  });
});

describe('Stream 1: nativeBridge & appleSpeechStrategy on Android', () => {
  const originalOs = Platform.OS;

  afterEach(() => {
    (Platform as any).OS = originalOs;
    jest.resetModules();
  });

  test('nativeBridge loads LocalDmMetrics on Android and safely bypasses all 4 Apple-only modules', async () => {
    const requireOptionalNativeModule = jest.fn((name: string) => {
      if (name === 'LocalDmMetrics') {
        return { model: 'Pixel Tablet', build: '42', runtime: 'release' };
      }
      return { unexpected: true };
    });

    let bridgeMod!: typeof import('../src/data/nativeBridge');
    jest.isolateModules(() => {
      jest.doMock('react-native', () => ({ Platform: { OS: 'android' } }));
      jest.doMock('expo-modules-core', () => ({ requireOptionalNativeModule }));
      bridgeMod = require('../src/data/nativeBridge');
    });

    expect(bridgeMod.getNativeMetricsModule()).toEqual({
      model: 'Pixel Tablet',
      build: '42',
      runtime: 'release',
    });
    expect(bridgeMod.isNativeMetricsAvailable()).toBe(true);

    expect(bridgeMod.getNativePencilKitModule()).toBeNull();
    expect(bridgeMod.getNativeRolePdfModule()).toBeNull();
    expect(bridgeMod.getNativeImageViewerModule()).toBeNull();
    expect(bridgeMod.getNativeAppleSpeechModule()).toBeNull();
    expect(bridgeMod.isNativePencilKitAvailable()).toBe(false);
    expect(bridgeMod.isNativeRolePdfAvailable()).toBe(false);
    expect(bridgeMod.isNativeImageViewerAvailable()).toBe(false);
    expect(bridgeMod.isNativeAppleSpeechAvailable()).toBe(false);

    // Only LocalDmMetrics should be queried on Android.
    expect(requireOptionalNativeModule).toHaveBeenCalledTimes(1);
    expect(requireOptionalNativeModule).toHaveBeenCalledWith('LocalDmMetrics');

    await expect(bridgeMod.PencilKitBridge.setToolPickerVisible(true)).resolves.toBeUndefined();
    await expect(bridgeMod.PencilKitBridge.undo('p1')).resolves.toBeUndefined();
    await expect(bridgeMod.PencilKitBridge.redo('p1')).resolves.toBeUndefined();
    await expect(bridgeMod.PencilKitBridge.clearPage('s', 'r', 'p1')).resolves.toBeUndefined();
    await expect(bridgeMod.PencilKitBridge.clearSession('s')).resolves.toBeUndefined();
    await expect(bridgeMod.PencilKitBridge.preloadImages(['http://pc/1'])).resolves.toBeUndefined();
    await expect(bridgeMod.PencilKitBridge.preloadDrawings('s', 'r', ['p1'])).resolves.toBeUndefined();
    await expect(bridgeMod.PencilKitBridge.resetZoom('p1')).resolves.toBeUndefined();

    await expect(bridgeMod.AppleSpeechBridge.isAvailable()).resolves.toBe(false);
    await expect(bridgeMod.AppleSpeechBridge.prepare(['zh-CN'])).resolves.toBeNull();
    await expect(bridgeMod.AppleSpeechBridge.transcribeFile('file:///a.wav', 'zh-CN')).resolves.toBeNull();
    await expect(bridgeMod.AppleSpeechBridge.transcribeBase64('AQID', 16000, 'zh-CN')).resolves.toBeNull();
  });

  test('nativeBridge returns null instead of throwing when requireOptionalNativeModule throws', () => {
    let bridgeMod!: typeof import('../src/data/nativeBridge');
    jest.isolateModules(() => {
      jest.doMock('react-native', () => ({ Platform: { OS: 'android' } }));
      jest.doMock('expo-modules-core', () => ({
        requireOptionalNativeModule: () => {
          throw new Error('host bridge unavailable');
        },
      }));
      bridgeMod = require('../src/data/nativeBridge');
    });

    expect(bridgeMod.getNativeMetricsModule()).toBeNull();
    expect(bridgeMod.isNativeMetricsAvailable()).toBe(false);
  });

  test('defaultAppleSpeechController bypasses Apple Speech on Android and routes straight to server fallback', async () => {
    let speechMod!: typeof import('../src/data/appleSpeechStrategy');
    jest.isolateModules(() => {
      jest.doMock('react-native', () => ({ Platform: { OS: 'android' } }));
      jest.doMock('expo-modules-core', () => ({
        requireOptionalNativeModule: jest.fn(() => null),
      }));
      speechMod = require('../src/data/appleSpeechStrategy');
    });

    expect(await speechMod.defaultAppleSpeechController.warmUp(['zh-CN'])).toBeNull();

    const fallbackToServer = jest.fn(async () => ({
      text: '  安卓服务端转写结果  ',
      serverRecordingSaved: true,
    }));
    const result = await speechMod.defaultAppleSpeechController.transcribeWithFallback({
      fileUri: 'file:///android-voice.pcm',
      wavBytes: new Uint8Array([1, 2, 3, 4]),
      isCurrent: () => true,
      fallbackToServer,
    });

    expect(result).toEqual({
      text: '安卓服务端转写结果',
      source: 'server',
      serverRecordingSaved: true,
    });
    expect(fallbackToServer).toHaveBeenCalledTimes(1);
  });
});

describe('Stream 1: useAndroidPcmRecorder.android.ts lifecycle, validation & cleanup', () => {
  afterEach(() => {
    jest.resetModules();
  });

  function mountRecorder(streamOverrides: Record<string, unknown> = {}) {
    const deletedUris: string[] = [];
    const stream = {
      sampleRate: 16000,
      channels: 1,
      start: jest.fn(async () => {}),
      stop: jest.fn(() => {}),
      startFileRecordingAsync: jest.fn(async () => ({ uri: 'file:///cache/rec-1.pcm' })),
      stopFileRecordingAsync: jest.fn(async () => ({
        uri: 'file:///cache/rec-1.pcm',
        duration: 1.5,
        size: 3200,
        sampleRate: 16000,
        channels: 1,
        encoding: 'int16' as const,
      })),
      ...streamOverrides,
    };

    const useAudioStream = jest.fn(() => ({ stream, isStreaming: false }));
    let hookModule!: typeof import('../src/data/useAndroidPcmRecorder.android');

    jest.isolateModules(() => {
      jest.doMock('react', () => React);
      jest.doMock('expo-audio', () => ({ useAudioStream }));
      jest.doMock('expo-file-system', () => ({
        File: class MockFile {
          constructor(private readonly uri: string) {}
          delete() {
            deletedUris.push(this.uri);
          }
        },
      }));
      hookModule = require('../src/data/useAndroidPcmRecorder.android');
    });

    const dom = setupDom();
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    let recorder!: PcmRecorder;

    function Harness() {
      recorder = hookModule.useAndroidPcmRecorder();
      return null;
    }

    act(() => {
      root.render(React.createElement(Harness));
    });

    return {
      recorder,
      stream,
      useAudioStream,
      deletedUris,
      unmount: () => act(() => { root.unmount(); }),
    };
  }

  test('records 16kHz mono int16 PCM cleanly and preserves valid file URI', async () => {
    const { recorder, stream, useAudioStream, deletedUris, unmount } = mountRecorder();
    try {
      expect(useAudioStream).toHaveBeenCalledWith({ sampleRate: 16000, channels: 1, encoding: 'int16' });

      await recorder.prepareToRecordAsync();
      expect(stream.start).toHaveBeenCalledTimes(1);
      expect(stream.startFileRecordingAsync).toHaveBeenCalledWith({ format: 'pcm' });
      expect(recorder.uri).toBe('file:///cache/rec-1.pcm');

      recorder.record();
      await recorder.stop();

      expect(stream.stopFileRecordingAsync).toHaveBeenCalledTimes(1);
      expect(stream.stop).toHaveBeenCalledTimes(1);
      expect(recorder.uri).toBe('file:///cache/rec-1.pcm');
      expect(deletedUris).toEqual([]);

      // Second stop is a safe no-op.
      await recorder.stop();
      expect(stream.stopFileRecordingAsync).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
    }
  });

  test('rejects non-16kHz or stereo stream and stops stream even if stop() throws', async () => {
    const { recorder, stream, unmount } = mountRecorder({
      sampleRate: 48000,
      channels: 1,
      stop: jest.fn(() => {
        throw new Error('already stopped');
      }),
    });
    try {
      await expect(recorder.prepareToRecordAsync()).rejects.toThrow('16 kHz 单声道 PCM');
      expect(stream.stop).toHaveBeenCalledTimes(1);
      expect(recorder.uri).toBeNull();
    } finally {
      unmount();
    }
  });

  test('cleans up temp file and stream if stop() cancels an in-flight prepareToRecordAsync', async () => {
    const startRec = deferred<{ uri: string }>();
    const { recorder, stream, deletedUris, unmount } = mountRecorder({
      startFileRecordingAsync: jest.fn(() => startRec.promise),
      stopFileRecordingAsync: jest.fn(async () => ({
        uri: 'file:///cache/cancelled.pcm',
        duration: 0.1,
        size: 320,
        sampleRate: 16000,
        channels: 1,
        encoding: 'int16' as const,
      })),
    });
    try {
      const prepPromise = recorder.prepareToRecordAsync();
      await Promise.resolve();

      // Caller cancels while startFileRecordingAsync is still pending.
      await recorder.stop();
      startRec.resolve({ uri: 'file:///cache/cancelled.pcm' });
      await prepPromise;

      expect(recorder.uri).toBeNull();
      expect(deletedUris).toContain('file:///cache/cancelled.pcm');
      expect(stream.stop).toHaveBeenCalled();
    } finally {
      unmount();
    }
  });

  test('deletes finalized file and clears uri when PCM format or byte size is invalid', async () => {
    const badCases = [
      { sampleRate: 44100, channels: 1, encoding: 'int16', size: 1024 },
      { sampleRate: 16000, channels: 2, encoding: 'int16', size: 1024 },
      { sampleRate: 16000, channels: 1, encoding: 'float32', size: 1024 },
      { sampleRate: 16000, channels: 1, encoding: 'int16', size: 0 },
      { sampleRate: 16000, channels: 1, encoding: 'int16', size: 101 },
    ];

    for (const meta of badCases) {
      const { recorder, deletedUris, unmount } = mountRecorder({
        stopFileRecordingAsync: jest.fn(async () => ({
          uri: 'file:///cache/bad.pcm',
          duration: 0.5,
          ...meta,
        })),
      });
      try {
        await recorder.prepareToRecordAsync();
        await recorder.stop();
        expect(recorder.uri).toBeNull();
        expect(deletedUris).toContain('file:///cache/bad.pcm');
      } finally {
        unmount();
      }
    }
  });

  test('deletes partial file, stops stream, and rethrows when stopFileRecordingAsync fails', async () => {
    const { recorder, stream, deletedUris, unmount } = mountRecorder({
      stopFileRecordingAsync: jest.fn(async () => {
        throw new Error('io failure');
      }),
    });
    try {
      await recorder.prepareToRecordAsync();
      await expect(recorder.stop()).rejects.toThrow('io failure');
      expect(deletedUris).toContain('file:///cache/rec-1.pcm');
      expect(recorder.uri).toBeNull();
      expect(stream.stop).toHaveBeenCalledTimes(1);
    } finally {
      unmount();
    }
  });
});

describe('Stream 1: Android PDF export & ink overlay', () => {
  const originalOs = Platform.OS;

  afterEach(() => {
    (Platform as any).OS = originalOs;
    jest.resetModules();
  });

  function makeAppState(): AppState {
    const meta = {
      sessionId: 's1',
      generation: 1,
      roleId: 'r1',
      claimEpoch: 3,
      transitionEpoch: 0,
      instanceId: 'pc-1',
      pageCount: 2,
    };
    const api = new TabletApi('http://pc/', 'android-dev', async (url) => {
      const pathname = new URL(url).pathname;
      const isPage = /\/tablet\/role\/export\/\d+$/.test(pathname);
      return {
        status: 200,
        headers: { get: () => (isPage ? 'image/png' : 'application/json') },
        text: async () =>
          JSON.stringify(pathname === '/tablet/role/book' ? { roleId: 'r1', openedPages: 1 } : meta),
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      };
    });
    const strokesFor = jest.fn(() => [
      { tool: 'pen', color: '#112233', width: 0.005, points: [{ x: 0.1, y: 0.2 }, { x: 0.8, y: 0.9 }] },
      { tool: 'highlighter', color: 'rgba(255, 220, 0, 0.35)', width: 0.03, points: [{ x: 0.5, y: 0.5 }] },
    ] satisfies InkStroke[]);
    return {
      api,
      taskIdentityEpoch: 1,
      sessionId: 's1',
      generation: 1,
      myRoleId: 'r1',
      myRole: { displayName: '林医生' },
      pencilSessionKey: 's1_1',
      pencilRoleKey: 'r1',
      openedPages: 1,
      rolePageCount: 2,
      readerNotes: { inkReady: true, committedStrokesFor: strokesFor },
    } as unknown as AppState;
  }

  test('exports Android PDF with SVG ink overlay and shares with application/pdf (no iOS UTI)', async () => {
    const printToFileAsync = jest.fn(async (_opts: { html: string; width: number; height: number }) => ({
      uri: 'file:///android-ink.pdf',
      numberOfPages: 1,
    }));
    const shareAsync = jest.fn(async () => {});
    const deleted: string[] = [];

    let pdfMod!: typeof import('../src/data/rolePdfExport');
    jest.isolateModules(() => {
      jest.doMock('react-native', () => ({ Platform: { OS: 'android' } }));
      jest.doMock('expo-print', () => ({ printToFileAsync }));
      jest.doMock('expo-sharing', () => ({ shareAsync }));
      jest.doMock('expo-file-system', () => ({
        Directory: class { delete() {} },
        File: class {
          constructor(private readonly u: string) {}
          delete() { deleted.push(this.u); }
        },
      }));
      jest.doMock('../src/data/nativeBridge', () => ({
        getNativePencilKitModule: () => null,
        getNativeRolePdfModule: () => null,
      }));
      pdfMod = require('../src/data/rolePdfExport');
    });

    const app = makeAppState();
    try {
      const res = await pdfMod.exportRolePdf(app, { includeLocalInk: true, share: true });
      expect(res.ok).toBe(true);
      expect(printToFileAsync).toHaveBeenCalledTimes(1);
      const printArgs = printToFileAsync.mock.calls[0]![0] as { html: string; width: number; height: number };
      expect(printArgs.width).toBe(612);
      expect(printArgs.height).toBe(792);
      expect(printArgs.html).toContain('<svg viewBox="0 0 1 1"');
      expect(printArgs.html).toContain('#112233');
      expect(printArgs.html).toContain('rgba(255, 220, 0, 0.35)');
      expect(printArgs.html).toContain('<circle');
      expect(shareAsync).toHaveBeenCalledWith('file:///android-ink.pdf', { mimeType: 'application/pdf' });
      // Annotated temp file is cleaned up after sharing.
      expect(deleted).toContain('file:///android-ink.pdf');
    } finally {
      app.api?.close();
    }
  });

  test('rolePdfExport web error copy is tablet-neutral rather than iPad-only', async () => {
    let pdfMod!: typeof import('../src/data/rolePdfExport');
    jest.isolateModules(() => {
      jest.doMock('react-native', () => ({ Platform: { OS: 'web' } }));
      jest.doMock('expo-print', () => ({ printToFileAsync: jest.fn() }));
      jest.doMock('expo-sharing', () => ({ shareAsync: jest.fn() }));
      jest.doMock('expo-file-system', () => ({ Directory: class {}, File: class {} }));
      pdfMod = require('../src/data/rolePdfExport');
    });

    const app = makeAppState();
    try {
      const exportRes = await pdfMod.exportRolePdf(app);
      const verifyRes = await pdfMod.verifyRolePdfAccess(app);
      expect(exportRes.ok).toBe(false);
      expect(verifyRes.ok).toBe(false);
      expect(exportRes.message).not.toContain('iPad');
      expect(verifyRes.message).not.toContain('iPad');
    } finally {
      app.api?.close();
    }
  });

  test('prepareAndroidRolePdf rejects empty pages, handles throwing discard on page mismatch, and rejects invalid strokes', async () => {
    await expect(
      prepareAndroidRolePdf([], async () => ({ uri: 'file:///x.pdf', numberOfPages: 0 }), jest.fn()),
    ).rejects.toThrow('没有可导出');

    const throwingDiscard = jest.fn(() => {
      throw new Error('delete failed');
    });
    await expect(
      prepareAndroidRolePdf(
        [{ contentType: 'image/png', base64: 'AAA' }],
        async () => ({ uri: 'file:///bad.pdf', numberOfPages: 2 }),
        throwingDiscard,
      ),
    ).rejects.toThrow('PDF 页数不一致');
    expect(throwingDiscard).toHaveBeenCalledWith('file:///bad.pdf');

    expect(() =>
      androidRolePdfHtml([
        {
          contentType: 'image/png',
          base64: 'AAA',
          strokes: [{ tool: 'pen', color: 'javascript:alert(1)', width: 0.01, points: [{ x: 0.5, y: 0.5 }] }],
        },
      ]),
    ).toThrow('批注数据无效');
  });
});

describe('Stream 1: NativePencilCanvas Android SVG fallback alignment & safety', () => {
  const originalOs = Platform.OS;

  afterEach(() => {
    (Platform as any).OS = originalOs;
    jest.resetModules();
  });

  test('renders aligned SVG ink overlay on Android without calling requireNativeViewManager and skips non-finite points', () => {
    const requireNativeViewManager = jest.fn();
    let CanvasMod!: typeof import('../src/components/NativePencilCanvas');

    jest.isolateModules(() => {
      jest.doMock('react', () => React);
      jest.doMock('expo-modules-core', () => ({
        requireOptionalNativeModule: () => null,
        requireNativeViewManager,
      }));
      jest.doMock('../src/theme/ThemeContext', () => ({
        useTheme: () => ({ isDark: false }),
      }));
      jest.doMock('../src/components/NightFilterImage', () => ({
        NightFilterImage: () => null,
      }));
      jest.doMock('react-native-svg', () => {
        const R = require('react');
        const Svg = ({ children, viewBox }: any) => R.createElement('svg', { 'data-viewbox': viewBox }, children);
        const Path = ({ d, stroke, strokeWidth }: any) =>
          R.createElement('path', { 'data-d': d, 'data-stroke': stroke, 'data-width': String(strokeWidth) });
        return { __esModule: true, default: Svg, Svg, Path };
      });
      jest.doMock('react-native', () => {
        const R = require('react');
        return {
          Platform: { OS: 'android' },
          StyleSheet: {
            create: (s: unknown) => s,
            absoluteFill: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 },
          },
          View: ({ children, style, pointerEvents }: any) => {
            const flat = Array.isArray(style)
              ? Object.assign({}, ...style.filter(Boolean))
              : (style ?? {});
            return R.createElement(
              'div',
              {
                'data-pointer-events': pointerEvents,
                'data-left': flat.left !== undefined ? String(flat.left) : undefined,
                'data-top': flat.top !== undefined ? String(flat.top) : undefined,
                'data-width': flat.width !== undefined ? String(flat.width) : undefined,
                'data-height': flat.height !== undefined ? String(flat.height) : undefined,
                'data-opacity': flat.opacity !== undefined ? String(flat.opacity) : undefined,
              },
              children,
            );
          },
        };
      });
      CanvasMod = require('../src/components/NativePencilCanvas');
    });

    expect(requireNativeViewManager).not.toHaveBeenCalled();

    const notes = new ReaderNotes();
    notes.setShowcaseInMemory(true);
    notes.selectTool('pen');
    notes.beginStroke(1, 100, 280, 400, 560);

    const committed: InkStroke[] = [
      { tool: 'pen', color: '#112233', width: 0.005, points: [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.6 }] },
      { tool: 'pen', color: '#999999', width: Number.NaN, points: [{ x: Number.NaN, y: 0.5 }] },
    ];

    const dom = setupDom();
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const containerW = 800;
    const containerH = 600;
    const aspect = 0.75;
    const expectedRect = computeContainedPageRect(containerW, containerH, aspect);

    act(() => {
      root.render(
        React.createElement(CanvasMod.NativePencilCanvas, {
          sessionKey: 's1',
          roleId: 'r1',
          pageKey: 'role_1',
          nightMode: 'off',
          contentFit: 'contain',
          aspectRatio: aspect,
          containerWidth: containerW,
          containerHeight: containerH,
          fallbackStrokes: committed,
          inkNotes: notes,
          inkPage: 1,
          eraseProgress: 0.4,
          interactive: false,
        }),
      );
    });

    const outer = container.firstElementChild as HTMLElement;
    expect(outer.getAttribute('data-pointer-events')).toBe('none');

    const svgEl = container.querySelector('svg');
    expect(svgEl).not.toBeNull();
    expect(svgEl!.getAttribute('data-viewbox')).toBe('0 0 400 560');

    const svgWrapper = svgEl!.parentElement as HTMLElement;
    expect(Number(svgWrapper.getAttribute('data-left'))).toBeCloseTo(expectedRect.x, 3);
    expect(Number(svgWrapper.getAttribute('data-top'))).toBeCloseTo(expectedRect.y, 3);
    expect(Number(svgWrapper.getAttribute('data-width'))).toBeCloseTo(expectedRect.width, 3);
    expect(Number(svgWrapper.getAttribute('data-height'))).toBeCloseTo(expectedRect.height, 3);
    expect(Number(svgWrapper.getAttribute('data-opacity'))).toBeCloseTo(0.6, 3);

    // 1 valid committed stroke + 1 live draft stroke; invalid NaN stroke skipped.
    const paths = Array.from(container.querySelectorAll('path'));
    expect(paths).toHaveLength(2);
    expect(paths[0]!.getAttribute('data-stroke')).toBe('#112233');
    expect(paths[0]!.getAttribute('data-d')).not.toContain('NaN');
    expect(paths[1]!.getAttribute('data-d')).not.toContain('NaN');

    // contentFit="cover" must align the SVG overlay with computeCoveredPageRect
    const expectedCover = computeCoveredPageRect(containerW, containerH, aspect);
    act(() => {
      root.render(
        React.createElement(CanvasMod.NativePencilCanvas, {
          sessionKey: 's1',
          roleId: 'r1',
          pageKey: 'role_1',
          nightMode: 'off',
          contentFit: 'cover',
          aspectRatio: aspect,
          containerWidth: containerW,
          containerHeight: containerH,
          fallbackStrokes: committed,
          inkNotes: notes,
          inkPage: 1,
          eraseProgress: 0,
          interactive: false,
        }),
      );
    });
    const coverWrapper = container.querySelector('svg')!.parentElement as HTMLElement;
    expect(Number(coverWrapper.getAttribute('data-left'))).toBeCloseTo(expectedCover.x, 3);
    expect(Number(coverWrapper.getAttribute('data-top'))).toBeCloseTo(expectedCover.y, 3);
    expect(Number(coverWrapper.getAttribute('data-width'))).toBeCloseTo(expectedCover.width, 3);
    expect(Number(coverWrapper.getAttribute('data-height'))).toBeCloseTo(expectedCover.height, 3);

    act(() => {
      root.unmount();
    });
  });
});
