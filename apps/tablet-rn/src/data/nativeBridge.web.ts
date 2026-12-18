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

export function getNativePencilKitModule(): PencilKitNativeModule | null {
  return null;
}

export function getNativeRolePdfModule(): RolePdfNativeModule | null {
  return null;
}

export function getNativeImageViewerModule(): NativeImageViewerModule | null {
  return null;
}

export function getNativeAppleSpeechModule(): AppleSpeechNativeModule | null {
  return null;
}

export function isNativePencilKitAvailable(): boolean {
  return false;
}

export function isNativeImageViewerAvailable(): boolean {
  return false;
}

export function isNativeRolePdfAvailable(): boolean {
  return false;
}

export function isNativeAppleSpeechAvailable(): boolean {
  return false;
}

export const AppleSpeechBridge = {
  async isAvailable(): Promise<boolean> {
    return false;
  },
  async prepare(_locales?: string[]): Promise<string | null> {
    return null;
  },
  async transcribeFile(_fileUri: string, _locale: string): Promise<string | null> {
    return null;
  },
  async transcribeBase64(_base64Audio: string, _sampleRate: number, _locale: string): Promise<string | null> {
    return null;
  },
};

export const PencilKitBridge = {
  async setToolPickerVisible(_visible: boolean): Promise<void> {},
  async undo(_pageKey?: string | null): Promise<void> {},
  async redo(_pageKey?: string | null): Promise<void> {},
  async getHistoryState(
    _sessionKey: string,
    _roleId: string,
    _pageKey?: string | null,
  ): Promise<PencilKitHistoryState> {
    return { canUndo: false, canRedo: false };
  },
  addHistoryListener(_listener: (event: PencilKitHistoryEvent) => void): () => void {
    return () => {};
  },
  async clearPage(_sessionKey: string, _roleId: string, _pageKey?: string | null): Promise<void> {},
  async clearSession(_keepSessionKey?: string | null): Promise<void> {},
  async preloadImages(
    _urls: string[],
    _deviceHeader?: string | null,
    _secretHeader?: string | null,
  ): Promise<void> {},
  async preloadDrawings(
    _sessionKey: string,
    _roleId: string,
    _pageKeys: string[],
  ): Promise<void> {},
  async resetZoom(_pageKey?: string | null): Promise<void> {},
  async renderRolePdfPageCropped(
    _sessionKey: string,
    _roleId: string,
    _page: number,
    _base64: string,
    _crop: RolePageCropRect,
    _maxDimension = 640,
  ): Promise<string | null> {
    return null;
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

export function getNativeBoardCanvasModule(): BoardCanvasNativeModule | null {
  return null;
}

export function isNativeBoardCanvasAvailable(): boolean {
  return false;
}

export const BoardCanvasBridge = {
  async exportStrokes(_instanceId = 'personal'): Promise<{ json: string; strokeCount: number; pointCount: number } | null> {
    return null;
  },
  async applyStrokes(_instanceId: string, _json: string): Promise<boolean> {
    return false;
  },
  async syncUndoState(_instanceId: string, _canUndo: boolean, _canRedo: boolean): Promise<void> {},
  async setToolPickerVisible(_instanceId: string, _visible: boolean): Promise<void> {},
  async clearCanvas(_instanceId = 'personal'): Promise<void> {},
  async scrollToPoint(_instanceId: string, _x: number, _y: number): Promise<void> {},
};
