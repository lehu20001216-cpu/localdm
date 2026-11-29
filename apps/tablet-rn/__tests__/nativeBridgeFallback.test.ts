import {
  getNativeImageViewerModule,
  getNativePencilKitModule,
  getNativeRolePdfModule,
  isNativeImageViewerAvailable,
  isNativePencilKitAvailable,
  isNativeRolePdfAvailable,
  PencilKitBridge,
} from '../src/data/nativeBridge';

describe('原生模块可选加载与 Expo Go 安全降级', () => {
  test('缺少原生模块时返回 null / false 且调用不抛错', async () => {
    expect(getNativePencilKitModule()).toBeNull();
    expect(getNativeRolePdfModule()).toBeNull();
    expect(getNativeImageViewerModule()).toBeNull();
    expect(isNativePencilKitAvailable()).toBe(false);
    expect(isNativeRolePdfAvailable()).toBe(false);
    expect(isNativeImageViewerAvailable()).toBe(false);

    await expect(PencilKitBridge.setToolPickerVisible(true)).resolves.toBeUndefined();
    await expect(PencilKitBridge.undo('role_1')).resolves.toBeUndefined();
    await expect(PencilKitBridge.redo('role_1')).resolves.toBeUndefined();
    await expect(PencilKitBridge.clearPage('s1', 'r1', 'role_1')).resolves.toBeUndefined();
    await expect(PencilKitBridge.clearSession('s1')).resolves.toBeUndefined();
    await expect(PencilKitBridge.preloadImages(['http://pc/1'])).resolves.toBeUndefined();
  });
});
