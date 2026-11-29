import { AndroidBackRegistry } from '../src/data/androidBackRegistry';

test('返回键按覆盖层优先级处理，同级后挂载优先，关闭后回到底层', () => {
  const reg = new AndroidBackRegistry();
  const root = jest.fn(() => true);
  const drawer = jest.fn(() => true);
  const dialog = jest.fn(() => true);
  const nested = jest.fn(() => true);
  reg.add(0, root);
  const removeDrawer = reg.add(70, drawer);
  const removeDialog = reg.add(100, dialog);
  const removeNested = reg.add(100, nested);
  expect(reg.dispatch()).toBe(true);
  expect(nested).toHaveBeenCalledTimes(1);
  expect(dialog).not.toHaveBeenCalled();
  removeNested();
  reg.dispatch();
  expect(dialog).toHaveBeenCalledTimes(1);
  removeDialog();
  reg.dispatch();
  expect(drawer).toHaveBeenCalledTimes(1);
  removeDrawer();
  reg.dispatch();
  expect(root).toHaveBeenCalledTimes(1);
});
