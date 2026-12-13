import React, { act } from 'react';
import { swipeTarget, usePagedPosition } from '../src/utils/pagedPosition';

const { JSDOM } = require('jsdom');

jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  useSharedValue: (v: number) => require('react').useRef({ value: v }).current,
  withTiming: (v: number) => ({ animateTo: v }),
}));
jest.mock('../src/theme/designEasing', () => ({ timing: () => ({}) }));

describe('翻页连续位置', () => {
  test('松手去向：拖过阈值或顺势一甩才换页，往回甩留在原页，不越过边界', () => {
    expect(swipeTarget(3, -100, 0, 60, 1, 9)).toBe(4);
    expect(swipeTarget(3, 100, 0, 60, 1, 9)).toBe(2);
    expect(swipeTarget(3, -20, 0, 60, 1, 9)).toBe(3);
    expect(swipeTarget(3, -20, -900, 60, 1, 9)).toBe(4);
    expect(swipeTarget(3, -200, 900, 60, 1, 9)).toBe(3);
    expect(swipeTarget(9, -200, -900, 60, 1, 9)).toBe(9);
  });

  test('手势已经滑向目标页时，页码更新不重播动画；点按换页照常滑；换本直接到位', async () => {
    const dom = new JSDOM('<div id="r"></div>');
    const keep = { window: (globalThis as any).window, document: (globalThis as any).document };
    Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
    try {
      let api!: ReturnType<typeof usePagedPosition>;
      const Probe = ({ page, scope }: { page: number; scope: string }) => {
        api = usePagedPosition(page, scope);
        return null;
      };
      const root = require('react-dom/client').createRoot(dom.window.document.getElementById('r'));
      const show = (page: number, scope = 'role') => act(async () => root.render(<Probe page={page} scope={scope} />));
      await show(1);
      api.position.value = 1.6;
      api.settle(2);
      await show(2);
      expect(api.position.value).toBe(1.6);
      api.position.value = 2;
      await show(3);
      expect(api.position.value).toEqual({ animateTo: 3 });
      api.position.value = 3;
      await show(1, 'handbook');
      expect(api.position.value).toBe(1);
      await act(async () => root.unmount());
    } finally {
      Object.assign(globalThis, keep);
    }
  });
});
