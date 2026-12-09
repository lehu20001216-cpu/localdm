import { captureTaskIdentity, isTaskIdentityCurrent } from '../src/data/taskIdentity';
import type { TabletApi } from '../src/data/api';
import { openImageViewerTask } from '../src/data/imageViewerTask';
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

describe('原生模块可选加载与 Expo Go 安全降级', () => {
  test('缺少原生模块时返回 null / false 且调用不抛错', async () => {
    expect(getNativePencilKitModule()).toBeNull();
    expect(getNativeRolePdfModule()).toBeNull();
    expect(getNativeImageViewerModule()).toBeNull();
    expect(getNativeAppleSpeechModule()).toBeNull();
    expect(isNativePencilKitAvailable()).toBe(false);
    expect(isNativeRolePdfAvailable()).toBe(false);
    expect(isNativeImageViewerAvailable()).toBe(false);
    expect(isNativeAppleSpeechAvailable()).toBe(false);

    await expect(PencilKitBridge.setToolPickerVisible(true)).resolves.toBeUndefined();
    await expect(PencilKitBridge.undo('role_1')).resolves.toBeUndefined();
    await expect(PencilKitBridge.redo('role_1')).resolves.toBeUndefined();
    await expect(PencilKitBridge.clearPage('s1', 'r1', 'role_1')).resolves.toBeUndefined();
    await expect(PencilKitBridge.clearSession('s1')).resolves.toBeUndefined();
    await expect(PencilKitBridge.preloadImages(['http://pc/1'])).resolves.toBeUndefined();
    await expect(PencilKitBridge.preloadDrawings('s1', 'r1', ['role_1', 'role_2'])).resolves.toBeUndefined();
    await expect(PencilKitBridge.resetZoom('role_1')).resolves.toBeUndefined();

    await expect(AppleSpeechBridge.isAvailable()).resolves.toBe(false);
    await expect(AppleSpeechBridge.prepare(['zh-CN'])).resolves.toBeNull();
    await expect(AppleSpeechBridge.transcribeFile('file:///voice.wav', 'zh-CN')).resolves.toBeNull();
    await expect(AppleSpeechBridge.transcribeBase64('AQID', 16000, 'zh-CN')).resolves.toBeNull();
  });
});

describe('F-015 原生看图器失败与身份切换', () => {
  test('拒绝时同局只回落一次，原生成功不回落', async () => {
    const fallback = jest.fn();
    const onClose = jest.fn();
    await openImageViewerTask(() => true, async () => { throw new Error('native'); }, onClose, fallback);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    await openImageViewerTask(() => true, async () => 2, onClose, fallback);
    expect(onClose).toHaveBeenCalledWith(2);
    expect(fallback).toHaveBeenCalledTimes(1);
  });

  test('换局后原生晚到拒绝或成功均不得打开旧浮层或改变页码', async () => {
    for (const rejects of [true, false]) {
      const app = { api: {} as TabletApi, sessionId: 's', generation: 1, myRoleId: 'r', taskIdentityEpoch: 0 };
      const identity = captureTaskIdentity(app)!;
      let settle!: () => void;
      const native = new Promise<number>((resolve, reject) => {
        settle = () => rejects ? reject(new Error('native')) : resolve(1);
      });
      const fallback = jest.fn();
      const onClose = jest.fn();
      const task = openImageViewerTask(() => isTaskIdentityCurrent(app, identity), () => native, onClose, fallback);
      app.generation++;
      settle();
      await task;
      expect(fallback).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
    }
  });
});
