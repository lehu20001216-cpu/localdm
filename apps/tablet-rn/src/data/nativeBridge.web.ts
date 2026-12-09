export interface PencilKitNativeModule {
  setToolPickerVisible(visible: boolean): Promise<void>;
  undo(pageKey?: string | null): Promise<void>;
  redo(pageKey?: string | null): Promise<void>;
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

export function getNativePencilKitModule(): PencilKitNativeModule | null {
  return null;
}

export function getNativeRolePdfModule(): RolePdfNativeModule | null {
  return null;
}

export function getNativeImageViewerModule(): NativeImageViewerModule | null {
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

export const PencilKitBridge = {
  async setToolPickerVisible(_visible: boolean): Promise<void> {},
  async undo(_pageKey?: string | null): Promise<void> {},
  async redo(_pageKey?: string | null): Promise<void> {},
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
};
