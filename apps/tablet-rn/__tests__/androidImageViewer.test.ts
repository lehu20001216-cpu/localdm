import { openImageViewerTask } from '../src/data/imageViewerTask';
import { captureTaskIdentity, isTaskIdentityCurrent } from '../src/data/taskIdentity';
import type { TabletApi } from '../src/data/api';

test('安卓无原生模块时仅在 F-015 身份有效的情况下进入 RN 看图器', async () => {
  const app = { api: {} as TabletApi, sessionId: 's', generation: 1, myRoleId: 'r', taskIdentityEpoch: 0 };
  const identity = captureTaskIdentity(app)!;
  const fallback = jest.fn();
  const close = jest.fn();
  const current = () => isTaskIdentityCurrent(app, identity);
  await openImageViewerTask(current, null, close, fallback);
  expect(fallback).toHaveBeenCalledTimes(1);
  app.taskIdentityEpoch++;
  await openImageViewerTask(current, null, close, fallback);
  expect(fallback).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
});
