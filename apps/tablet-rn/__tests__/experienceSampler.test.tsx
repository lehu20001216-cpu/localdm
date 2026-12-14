import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { ExperienceSampler, excessAt60Hz } from '../src/components/ExperienceSampler';

let mockActive: (next: string) => void;
let mockFrame: ((e: { timeSincePreviousFrame: number | null }) => void) | null;
const mockRecord = jest.fn();
const mockSnapshot = jest.fn();
const mockRemove = jest.fn();

jest.mock('react-native', () => ({ AppState: {
  currentState: 'active',
  addEventListener: (_: string, f: typeof mockActive) => { mockActive = f; return { remove: mockRemove }; },
} }));
jest.mock('../src/data/friction', () => ({
  friction: { frames: (...values: number[]) => mockRecord(...values), snapshot: () => mockSnapshot() },
}));
jest.mock('react-native-reanimated', () => ({
  runOnJS: (fn: unknown) => fn,
  useSharedValue: (value: number) => ({ value }),
  useFrameCallback: (frame: typeof mockFrame) => {
    require('react').useEffect(() => {
      mockFrame = frame;
      return () => { mockFrame = null; };
    }, [frame]);
  },
}));

test('foreground interval windows aggregate before crossing threads and discard background time', async () => {
  const dom = new JSDOM('<body><main></main></body>');
  const oldDoc = globalThis.document;
  const g = globalThis as Record<string, unknown>;
  const oldAct = g.IS_REACT_ACT_ENVIRONMENT;
  g.document = dom.window.document;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(dom.window.document.querySelector('main')!);
  try {
    await act(async () => root.render(<ExperienceSampler epoch={4} />));
    expect(excessAt60Hz(25)).toBe(0);
    mockFrame!({ timeSincePreviousFrame: null });
    for (let i = 0; i < 95; i++) mockFrame!({ timeSincePreviousFrame: 10 });
    expect(mockRecord).not.toHaveBeenCalled();
    mockFrame!({ timeSincePreviousFrame: 50 });
    expect(mockRecord).toHaveBeenCalledTimes(1);
    expect(mockRecord.mock.calls[0]![0]).toBe(4);
    expect(mockRecord.mock.calls[0]![1]).toBe(1000);
    expect(mockRecord.mock.calls[0]![2]).toBeCloseTo(33.3333, 3);
    await act(async () => mockActive('background'));
    expect(mockFrame).toBeNull();
    await act(async () => mockActive('active'));
    mockFrame!({ timeSincePreviousFrame: null });
    expect(mockRecord).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    expect(mockSnapshot).toHaveBeenCalledTimes(1);
    expect(mockRemove).toHaveBeenCalledTimes(1);
    dom.window.close();
    g.document = oldDoc;
    g.IS_REACT_ACT_ENVIRONMENT = oldAct;
  }
});
