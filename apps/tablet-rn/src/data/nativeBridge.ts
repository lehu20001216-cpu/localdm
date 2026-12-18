import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

export interface PencilKitHistoryState {
  canUndo: boolean;
  canRedo: boolean;
}

export interface PencilKitHistoryEvent extends PencilKitHistoryState {
  sessionKey: string;
  roleId: string;
  pageKey: string;
}

export interface RolePageCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PencilKitNativeModule {
  renderRolePdfPage?(sessionKey: string, roleId: string, page: number, base64: string): Promise<string>;
  renderRolePdfPageCropped?(
    sessionKey: string,
    roleId: string,
    page: number,
    base64: string,
    cropX: number,
    cropY: number,
    cropW: number,
    cropH: number,
    maxDimension: number,
  ): Promise<string>;
  setToolPickerVisible(visible: boolean): Promise<void>;
  undo(pageKey?: string | null): Promise<void>;
  redo(pageKey?: string | null): Promise<void>;
  getHistoryState?(sessionKey: string, roleId: string, pageKey?: string | null): Promise<PencilKitHistoryState>;
  addListener?(eventName: 'onHistoryChanged', listener: (event: PencilKitHistoryEvent) => void): { remove: () => void };
  clearPage(sessionKey: string, roleId: string, pageKey?: string | null): Promise<void>;
  clearSession(keepSessionKey?: string | null): Promise<void>;
  preloadImages(urls: string[], deviceHeader?: string | null, secretHeader?: string | null): Promise<void>;
  preloadDrawings?(sessionKey: string, roleId: string, pageKeys: string[]): Promise<void>;
  listAnnotatedPages?(sessionKey: string, roleId: string): Promise<string[]>;
  resetZoom?(pageKey?: string | null): Promise<void>;
}

export interface RolePdfNativeModule {
  exportRolePdf(fileName: string, base64Pages: string[]): Promise<string>;
  prepareRolePdf?(fileName: string, base64Pages: string[]): Promise<string>;
}

export interface NativeImageViewerItem {
  uri: string;
  headers?: Record<string, string>;
  aspectRatio?: number;
}

export interface NativeImageViewerModule {
  openGallery(items: NativeImageViewerItem[], initialIndex: number, nightMode: string): Promise<number>;
}

export interface AppleSpeechNativeModule {
  isAvailable(): Promise<boolean>;
  prepare(locales?: string[]): Promise<string | null>;
  transcribeFile(fileUri: string, locale: string): Promise<string | null>;
  transcribeBase64(base64Audio: string, sampleRate: number, locale: string): Promise<string | null>;
}

export interface MetricsNativeModule {
  readonly model?: string;
  readonly build?: string;
  readonly runtime?: string;
}

let cachedPencilKit: PencilKitNativeModule | null | undefined;
let cachedRolePdf: RolePdfNativeModule | null | undefined;
let cachedImageViewer: NativeImageViewerModule | null | undefined;
let cachedAppleSpeech: AppleSpeechNativeModule | null | undefined;
let cachedMetrics: MetricsNativeModule | null | undefined;

function loadOptionalNativeModule<T>(name: string): T | null {
  try {
    return requireOptionalNativeModule<T>(name);
  } catch {
    return null;
  }
}

export function getNativeMetricsModule(): MetricsNativeModule | null {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null;
  if (cachedMetrics !== undefined) return cachedMetrics;
  cachedMetrics = loadOptionalNativeModule<MetricsNativeModule>('LocalDmMetrics');
  return cachedMetrics;
}

export function getNativePencilKitModule(): PencilKitNativeModule | null {
  if (Platform.OS !== 'ios') return null;
  if (cachedPencilKit !== undefined) return cachedPencilKit;
  cachedPencilKit = loadOptionalNativeModule<PencilKitNativeModule>('LocalDmPencilKit');
  return cachedPencilKit;
}

export function getNativeRolePdfModule(): RolePdfNativeModule | null {
  if (Platform.OS !== 'ios') return null;
  if (cachedRolePdf !== undefined) return cachedRolePdf;
  cachedRolePdf = loadOptionalNativeModule<RolePdfNativeModule>('LocalDmRolePdfExport');
  return cachedRolePdf;
}

export function getNativeImageViewerModule(): NativeImageViewerModule | null {
  if (Platform.OS !== 'ios') return null;
  if (cachedImageViewer !== undefined) return cachedImageViewer;
  cachedImageViewer = loadOptionalNativeModule<NativeImageViewerModule>('LocalDmImageViewer');
  return cachedImageViewer;
}

export function getNativeAppleSpeechModule(): AppleSpeechNativeModule | null {
  if (Platform.OS !== 'ios') return null;
  if (cachedAppleSpeech !== undefined) return cachedAppleSpeech;
  cachedAppleSpeech = loadOptionalNativeModule<AppleSpeechNativeModule>('LocalDmAppleSpeech');
  return cachedAppleSpeech;
}

export function isNativeMetricsAvailable(): boolean {
  return getNativeMetricsModule() != null;
}

export function isNativePencilKitAvailable(): boolean {
  return getNativePencilKitModule() != null;
}

export function isNativeImageViewerAvailable(): boolean {
  return getNativeImageViewerModule() != null;
}

export function isNativeRolePdfAvailable(): boolean {
  return getNativeRolePdfModule() != null;
}

export function isNativeAppleSpeechAvailable(): boolean {
  return getNativeAppleSpeechModule() != null;
}

export const AppleSpeechBridge = {
  async isAvailable(): Promise<boolean> {
    const mod = getNativeAppleSpeechModule();
    if (!mod) return false;
    try {
      return Boolean(await mod.isAvailable());
    } catch {
      return false;
    }
  },
  async prepare(locales?: string[]): Promise<string | null> {
    const mod = getNativeAppleSpeechModule();
    if (!mod) return null;
    try {
      const selected = await mod.prepare(locales ?? []);
      return typeof selected === 'string' && selected.trim() ? selected.trim() : null;
    } catch {
      return null;
    }
  },
  async transcribeFile(fileUri: string, locale: string): Promise<string | null> {
    const mod = getNativeAppleSpeechModule();
    if (!mod) return null;
    try {
      const text = await mod.transcribeFile(fileUri, locale);
      return typeof text === 'string' && text.trim() ? text.trim() : null;
    } catch {
      return null;
    }
  },
  async transcribeBase64(base64Audio: string, sampleRate: number, locale: string): Promise<string | null> {
    const mod = getNativeAppleSpeechModule();
    if (!mod) return null;
    try {
      const text = await mod.transcribeBase64(base64Audio, sampleRate, locale);
      return typeof text === 'string' && text.trim() ? text.trim() : null;
    } catch {
      return null;
    }
  },
};

export const PencilKitBridge = {
  async setToolPickerVisible(visible: boolean): Promise<void> {
    const mod = getNativePencilKitModule();
    if (!mod) return;
    try {
      await mod.setToolPickerVisible(visible);
    } catch {
      // ignore in Expo Go
    }
  },
  async undo(pageKey?: string | null): Promise<void> {
    const mod = getNativePencilKitModule();
    if (!mod) return;
    try {
      await mod.undo(pageKey ?? null);
    } catch {
      // ignore
    }
  },
  async redo(pageKey?: string | null): Promise<void> {
    const mod = getNativePencilKitModule();
    if (!mod) return;
    try {
      await mod.redo(pageKey ?? null);
    } catch {
      // ignore
    }
  },
  async getHistoryState(
    sessionKey: string,
    roleId: string,
    pageKey?: string | null,
  ): Promise<PencilKitHistoryState> {
    const mod = getNativePencilKitModule();
    if (!mod?.getHistoryState) return { canUndo: false, canRedo: false };
    try {
      const res = await mod.getHistoryState(sessionKey, roleId, pageKey ?? null);
      return {
        canUndo: Boolean(res?.canUndo),
        canRedo: Boolean(res?.canRedo),
      };
    } catch {
      return { canUndo: false, canRedo: false };
    }
  },
  addHistoryListener(listener: (event: PencilKitHistoryEvent) => void): () => void {
    const mod = getNativePencilKitModule();
    if (!mod?.addListener) return () => {};
    try {
      const sub = mod.addListener('onHistoryChanged', listener);
      return () => {
        try {
          sub?.remove?.();
        } catch {
          // ignore
        }
      };
    } catch {
      return () => {};
    }
  },
  async clearPage(sessionKey: string, roleId: string, pageKey?: string | null): Promise<void> {
    const mod = getNativePencilKitModule();
    if (!mod) return;
    try {
      await mod.clearPage(sessionKey, roleId, pageKey ?? null);
    } catch {
      // ignore
    }
  },
  async clearSession(keepSessionKey?: string | null): Promise<void> {
    const mod = getNativePencilKitModule();
    if (!mod) return;
    try {
      await mod.clearSession(keepSessionKey ?? null);
    } catch {
      // ignore
    }
  },
  async preloadImages(
    urls: string[],
    deviceHeader?: string | null,
    secretHeader?: string | null,
  ): Promise<void> {
    if (urls.length === 0) return;
    const mod = getNativePencilKitModule();
    if (!mod) return;
    try {
      await mod.preloadImages(urls, deviceHeader ?? null, secretHeader ?? null);
    } catch {
      // ignore
    }
  },
  async preloadDrawings(
    sessionKey: string,
    roleId: string,
    pageKeys: string[],
  ): Promise<void> {
    if (pageKeys.length === 0) return;
    const mod = getNativePencilKitModule();
    if (!mod?.preloadDrawings) return;
    try {
      await mod.preloadDrawings(sessionKey, roleId, pageKeys);
    } catch {
      // ignore
    }
  },
  async listAnnotatedPages(sessionKey: string, roleId: string): Promise<string[]> {
    const mod = getNativePencilKitModule();
    if (!mod?.listAnnotatedPages) return [];
    try {
      const result = await mod.listAnnotatedPages(sessionKey, roleId);
      return Array.isArray(result) ? result.filter((k): k is string => typeof k === 'string' && k.length > 0) : [];
    } catch {
      return [];
    }
  },
  async resetZoom(pageKey?: string | null): Promise<void> {
    const mod = getNativePencilKitModule();
    if (!mod?.resetZoom) return;
    try {
      await mod.resetZoom(pageKey ?? null);
    } catch {
      // ignore
    }
  },
  async renderRolePdfPageCropped(
    sessionKey: string,
    roleId: string,
    page: number,
    base64: string,
    crop: RolePageCropRect,
    maxDimension = 640,
  ): Promise<string | null> {
    const mod = getNativePencilKitModule();
    if (!mod?.renderRolePdfPageCropped) return null;
    try {
      return await mod.renderRolePdfPageCropped(
        sessionKey,
        roleId,
        page,
        base64,
        crop.x,
        crop.y,
        crop.width,
        crop.height,
        maxDimension,
      );
    } catch {
      return null;
    }
  },
};

export interface BoardCanvasNativeModule {
  exportStrokes?(instanceId?: string | null): Promise<{ json: string; strokeCount: number; pointCount: number }>;
  applyStrokes?(instanceId: string | null, json: string): Promise<{ applied: boolean; strokeCount: number; pointCount: number }>;
  syncUndoState?(instanceId: string | null, canUndo: boolean, canRedo: boolean): Promise<void>;
  setToolPickerVisible?(instanceId: string | null, visible: boolean): Promise<void>;
  clearCanvas?(instanceId?: string | null): Promise<void>;
  scrollToPoint?(instanceId: string | null, x: number, y: number): Promise<void>;
}

let cachedBoardCanvas: BoardCanvasNativeModule | null | undefined;

export function getNativeBoardCanvasModule(): BoardCanvasNativeModule | null {
  if (Platform.OS !== 'ios') return null;
  if (cachedBoardCanvas !== undefined) return cachedBoardCanvas;
  cachedBoardCanvas = loadOptionalNativeModule<BoardCanvasNativeModule>('LocalDmBoardCanvas');
  return cachedBoardCanvas;
}

export function isNativeBoardCanvasAvailable(): boolean {
  return getNativeBoardCanvasModule() != null;
}

export const BoardCanvasBridge = {
  async exportStrokes(instanceId = 'personal'): Promise<{ json: string; strokeCount: number; pointCount: number } | null> {
    const mod = getNativeBoardCanvasModule();
    if (!mod?.exportStrokes) return null;
    try {
      return await mod.exportStrokes(instanceId);
    } catch {
      return null;
    }
  },
  async applyStrokes(instanceId: string, json: string): Promise<boolean> {
    const mod = getNativeBoardCanvasModule();
    if (!mod?.applyStrokes) return false;
    try {
      const res = await mod.applyStrokes(instanceId, json);
      return Boolean(res?.applied);
    } catch {
      return false;
    }
  },
  async syncUndoState(instanceId: string, canUndo: boolean, canRedo: boolean): Promise<void> {
    const mod = getNativeBoardCanvasModule();
    if (!mod?.syncUndoState) return;
    try {
      await mod.syncUndoState(instanceId, canUndo, canRedo);
    } catch {
      // ignore
    }
  },
  async setToolPickerVisible(instanceId: string, visible: boolean): Promise<void> {
    const mod = getNativeBoardCanvasModule();
    if (!mod?.setToolPickerVisible) return;
    try {
      await mod.setToolPickerVisible(instanceId, visible);
    } catch {
      // ignore
    }
  },
  async clearCanvas(instanceId = 'personal'): Promise<void> {
    const mod = getNativeBoardCanvasModule();
    if (!mod?.clearCanvas) return;
    try {
      await mod.clearCanvas(instanceId);
    } catch {
      // ignore
    }
  },
  async scrollToPoint(instanceId: string, x: number, y: number): Promise<void> {
    const mod = getNativeBoardCanvasModule();
    if (!mod?.scrollToPoint) return;
    try {
      await mod.scrollToPoint(instanceId, x, y);
    } catch {
      // ignore
    }
  },
};
