import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { BoardSpikeScreen } from '../BoardSpikeScreen';

jest.mock('react-native', () => {
  const ReactLib = jest.requireActual('react') as typeof React;
  const passthrough =
    (tag: string) =>
    ({
      children,
      testID,
      accessibilityLabel,
      accessibilityRole,
      onPress,
      disabled,
    }: {
      children?: React.ReactNode;
      testID?: string;
      accessibilityLabel?: string;
      accessibilityRole?: string;
      onPress?: () => void;
      disabled?: boolean;
    }) =>
      ReactLib.createElement(
        tag,
        {
          'data-testid': testID,
          'aria-label': accessibilityLabel,
          role: accessibilityRole,
          disabled: tag === 'button' ? Boolean(disabled) : undefined,
          onClick: disabled ? undefined : onPress,
        },
        children,
      );
  return {
    Platform: { OS: 'ios' },
    StyleSheet: {
      create: <T,>(styles: T): T => styles,
      hairlineWidth: 1,
      absoluteFill: {},
    },
    View: passthrough('div'),
    ScrollView: passthrough('div'),
    Text: passthrough('span'),
    Pressable: passthrough('button'),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 16, bottom: 16, left: 0, right: 0 }),
}));

jest.mock('../../../../modules/localdm-pencil-kit/src', () => ({
  isBoardSpikeNativeAvailable: () => false,
  BoardSpikeNativeView: () => null,
  BoardSpikeBridge: {
    exportStrokes: jest.fn(async () => null),
    applyStrokes: jest.fn(async () => null),
    roundtripRebuild: jest.fn(async () => null),
    syncUndoState: jest.fn(async () => {}),
    setToolPickerVisible: jest.fn(async () => {}),
    clearCanvas: jest.fn(async () => {}),
    resetZoom: jest.fn(async () => {}),
  },
}));

describe('BoardSpikeScreen', () => {
  test('renders three-boundary checklist, supports unified add/undo/redo, roundtrip comparison, and close', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const originalWindow = globalThis.window;
    const originalDocument = globalThis.document;
    const actGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previousAct = actGlobal.IS_REACT_ACT_ENVIRONMENT;

    globalThis.window = dom.window as unknown as Window & typeof globalThis;
    globalThis.document = dom.window.document;
    actGlobal.IS_REACT_ACT_ENVIRONMENT = true;

    const onClose = jest.fn();
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(<BoardSpikeScreen onClose={onClose} />);
      });

      const byTestId = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;

      expect(byTestId('board-spike-screen')).not.toBeNull();
      expect(byTestId('board-spike-check-b8')).not.toBeNull();
      expect(byTestId('board-spike-check-b9')).not.toBeNull();
      expect(byTestId('board-spike-check-b10')).not.toBeNull();

      // Add a sticker -> pushes to unified command stack -> undo & redo work
      const addStickerBtn = byTestId('board-spike-add-sticker') as HTMLButtonElement;
      await act(async () => {
        addStickerBtn.click();
      });

      const undoBtn = byTestId('board-spike-undo-btn') as HTMLButtonElement;
      expect(undoBtn.disabled).toBe(false);

      await act(async () => {
        undoBtn.click();
      });

      const redoBtn = byTestId('board-spike-redo-btn') as HTMLButtonElement;
      expect(redoBtn.disabled).toBe(false);

      // Toggle checklist item and verify plain-Chinese UI copy without forbidden symbols
      const checkB8 = byTestId('board-spike-check-b8') as HTMLButtonElement;
      await act(async () => {
        checkB8.click();
      });
      expect(checkB8.textContent).toContain('已通过');
      expect(container.textContent).not.toContain('✓');
      expect(container.textContent).not.toContain('→');

      // Run point-array roundtrip comparison -> opens comparison pane & displays metrics
      const compareBtn = byTestId('board-spike-compare-horizontal') as HTMLButtonElement;
      await act(async () => {
        compareBtn.click();
      });

      expect(byTestId('board-spike-fallback-compare')).not.toBeNull();
      expect(byTestId('board-spike-roundtrip-metrics')).not.toBeNull();
      expect(container.textContent).toContain('不依赖苹果私有 PKDrawing 二进制');

      // Close button calls onClose
      const closeBtn = byTestId('board-spike-close-btn') as HTMLButtonElement;
      await act(async () => {
        closeBtn.click();
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => root.unmount());
      globalThis.window = originalWindow;
      globalThis.document = originalDocument;
      actGlobal.IS_REACT_ACT_ENVIRONMENT = previousAct;
      dom.window.close();
    }
  });
});
