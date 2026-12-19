import React, { useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import { useV2 } from '../v2/theme';
import { BOARD_MIN_TEXT_HEIGHT, BOARD_MIN_TEXT_WIDTH } from './boardConstants';

export type ResizeHandleKind = 'nw' | 'ne' | 'sw' | 'se' | 'w' | 'e';

export interface TextBoxFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function computeResizedFrame(
  start: TextBoxFrame,
  handle: ResizeHandleKind,
  dx: number,
  dy: number,
  minW = BOARD_MIN_TEXT_WIDTH,
  minH = BOARD_MIN_TEXT_HEIGHT,
): TextBoxFrame {
  let { x, y, width, height } = start;

  if (handle === 'e' || handle === 'ne' || handle === 'se') {
    width = Math.max(minW, Math.round(start.width + dx));
  }
  if (handle === 'w' || handle === 'nw' || handle === 'sw') {
    const nextW = Math.max(minW, Math.round(start.width - dx));
    x = Math.round(start.x + (start.width - nextW));
    width = nextW;
  }
  if (handle === 'se' || handle === 'sw') {
    height = Math.max(minH, Math.round(start.height + dy));
  }
  if (handle === 'nw' || handle === 'ne') {
    const nextH = Math.max(minH, Math.round(start.height - dy));
    y = Math.round(start.y + (start.height - nextH));
    height = nextH;
  }

  return { x, y, width, height };
}

interface HandleDotProps {
  kind: ResizeHandleKind;
  frame: TextBoxFrame;
  scale: number;
  testIDPrefix: string;
  onPreview: (next: TextBoxFrame) => void;
  onCommit: (next: TextBoxFrame) => void;
}

function HandleDot({ kind, frame, scale, testIDPrefix, onPreview, onCommit }: HandleDotProps) {
  const { c } = useV2();
  const startFrameRef = useRef<TextBoxFrame>(frame);
  const scaleRef = useRef(scale);
  scaleRef.current = Math.max(0.1, scale);
  const callbacksRef = useRef({ onPreview, onCommit });
  callbacksRef.current = { onPreview, onCommit };
  const frameRef = useRef(frame);
  frameRef.current = frame;

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: () => true,
        onMoveShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponderCapture: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          startFrameRef.current = { ...frameRef.current };
        },
        onPanResponderMove: (_, g) => {
          const next = computeResizedFrame(
            startFrameRef.current,
            kind,
            g.dx / scaleRef.current,
            g.dy / scaleRef.current,
          );
          callbacksRef.current.onPreview(next);
        },
        onPanResponderRelease: (_, g) => {
          const next = computeResizedFrame(
            startFrameRef.current,
            kind,
            g.dx / scaleRef.current,
            g.dy / scaleRef.current,
          );
          callbacksRef.current.onCommit(next);
        },
        onPanResponderTerminate: () => {
          callbacksRef.current.onPreview({ ...startFrameRef.current });
        },
      }),
    [kind],
  );

  const isSide = kind === 'w' || kind === 'e';
  const posStyle =
    kind === 'nw'
      ? { left: -12, top: -12 }
      : kind === 'ne'
        ? { right: -12, top: -12 }
        : kind === 'sw'
          ? { left: -12, bottom: -12 }
          : kind === 'se'
            ? { right: -12, bottom: -12 }
            : kind === 'w'
              ? { left: -12, top: '50%' as const, marginTop: -12 }
              : { right: -12, top: '50%' as const, marginTop: -12 };

  return (
    <View
      testID={`${testIDPrefix}-handle-${kind}`}
      accessibilityRole="adjustable"
      accessibilityLabel={`调整文本框大小 ${kind}`}
      style={[styles.hitZone, posStyle]}
      {...responder.panHandlers}
    >
      <View
        pointerEvents="none"
        style={[
          isSide ? styles.sidePill : styles.cornerDot,
          {
            backgroundColor: c.pop,
            borderColor: c.acc,
          },
        ]}
      />
    </View>
  );
}

const HANDLE_KINDS: readonly ResizeHandleKind[] = ['nw', 'ne', 'sw', 'se', 'w', 'e'];

export interface BoardTextResizeHandlesProps {
  frame: TextBoxFrame;
  scale?: number;
  testIDPrefix: string;
  onPreview: (next: TextBoxFrame) => void;
  onCommit: (next: TextBoxFrame) => void;
}

/**
 * Notability 风格文本框 6 个拖柄：四角 + 左右两边。
 */
export function BoardTextResizeHandles({
  frame,
  scale = 1,
  testIDPrefix,
  onPreview,
  onCommit,
}: BoardTextResizeHandlesProps) {
  return (
    <>
      {HANDLE_KINDS.map((kind) => (
        <HandleDot
          key={kind}
          kind={kind}
          frame={frame}
          scale={scale}
          testIDPrefix={testIDPrefix}
          onPreview={onPreview}
          onCommit={onCommit}
        />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  hitZone: {
    position: 'absolute',
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 20,
  },
  cornerDot: {
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 1.8,
  },
  sidePill: {
    width: 7,
    height: 16,
    borderRadius: 4,
    borderWidth: 1.6,
  },
});
