import React, { useMemo, useRef, useState } from 'react';
import { PanResponder, Platform, Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import type { NotebookCropRect } from '../data/readerNotes';
import { SONG, mix, useV2 } from '../v2/theme';

export type ReaderCaptureAction = 'copy' | 'paste-mine' | 'paste-shared' | 'ask-host' | 'ask-host-whisper' | 'note';

export interface ReaderCaptureOverlayProps {
  visible: boolean;
  pageNum: number;
  busy?: boolean;
  /** Optional active page rectangle inside the host container so the crop box never overflows to neighbor pages. */
  pageRect?: { left: number; top: number; width: number; height: number } | null;
  onAction: (action: ReaderCaptureAction, cropRect: NotebookCropRect) => void;
  onCancel: () => void;
}

const DEFAULT_CROP: NotebookCropRect = {
  x: 0.14,
  y: 0.24,
  width: 0.72,
  height: 0.22,
};

const ACTIONS: ReadonlyArray<{ id: ReaderCaptureAction; label: string; accent?: boolean }> = [
  { id: 'copy', label: '复制' },
  { id: 'paste-mine', label: '贴到我的', accent: true },
  { id: 'paste-shared', label: '贴到共享' },
  { id: 'ask-host', label: '问主持人' },
  { id: 'ask-host-whisper', label: '私聊问' },
  { id: 'note', label: '记笔记' },
];

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

export function ReaderCaptureOverlay({
  visible,
  busy = false,
  pageRect = null,
  onAction,
  onCancel,
}: ReaderCaptureOverlayProps) {
  const { c } = useV2();
  const [boxSize, setBoxSize] = useState({ width: 560, height: 792 });
  const [crop, setCrop] = useState<NotebookCropRect>(DEFAULT_CROP);
  const [hasSelection, setHasSelection] = useState(true);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
  const sizeRef = useRef(boxSize);
  sizeRef.current = boxSize;

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 20 && height > 20) {
      setBoxSize({ width, height });
    }
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 4 || Math.abs(g.dy) > 4,
        onPanResponderGrant: (e) => {
          const { width, height } = sizeRef.current;
          const lx = clamp01(e.nativeEvent.locationX / Math.max(1, width));
          const ly = clamp01(e.nativeEvent.locationY / Math.max(1, height));
          dragOriginRef.current = { x: lx, y: ly };
        },
        onPanResponderMove: (e) => {
          const start = dragOriginRef.current;
          if (!start) return;
          const { width, height } = sizeRef.current;
          const curX = clamp01(e.nativeEvent.locationX / Math.max(1, width));
          const curY = clamp01(e.nativeEvent.locationY / Math.max(1, height));
          const x = Math.min(start.x, curX);
          const y = Math.min(start.y, curY);
          const w = Math.max(0.08, Math.abs(curX - start.x));
          const h = Math.max(0.06, Math.abs(curY - start.y));
          setCrop({
            x: Math.min(0.92, x),
            y: Math.min(0.94, y),
            width: Math.min(1 - x, w),
            height: Math.min(1 - y, h),
          });
          setHasSelection(true);
        },
        onPanResponderRelease: () => {
          dragOriginRef.current = null;
          setHasSelection(true);
        },
        onPanResponderTerminate: () => {
          dragOriginRef.current = null;
        },
      }),
    [],
  );

  if (!visible) return null;

  const selLeft = Math.round(crop.x * boxSize.width);
  const selTop = Math.round(crop.y * boxSize.height);
  const selWidth = Math.max(44, Math.round(crop.width * boxSize.width));
  const selHeight = Math.max(36, Math.round(crop.height * boxSize.height));

  const menuTop = selTop > 76 ? selTop - 58 : Math.min(boxSize.height - 62, selTop + selHeight + 12);

  return (
    <View
      testID="reader-capture-overlay"
      onLayout={handleLayout}
      style={[
        pageRect
          ? {
              position: 'absolute',
              left: pageRect.left,
              top: pageRect.top,
              width: pageRect.width,
              height: pageRect.height,
            }
          : StyleSheet.absoluteFill,
        styles.root,
      ]}
    >
      <View
        testID="reader-capture-drag-surface"
        style={[StyleSheet.absoluteFill, styles.veil]}
        {...panResponder.panHandlers}
      />

      {hasSelection && (
        <>
          <View
            testID="reader-capture-selection"
            pointerEvents="none"
            style={[
              styles.selectionBox,
              {
                left: selLeft,
                top: selTop,
                width: selWidth,
                height: selHeight,
                borderColor: c.acc,
              },
            ]}
          >
            <View style={[styles.handle, { left: -6, top: -6, borderColor: c.acc }]} />
            <View style={[styles.handle, { right: -6, top: -6, borderColor: c.acc }]} />
            <View style={[styles.handle, { left: -6, bottom: -6, borderColor: c.acc }]} />
            <View style={[styles.handle, { right: -6, bottom: -6, borderColor: c.acc }]} />
          </View>

          <View
            testID="reader-capture-menu"
            accessibilityRole="menu"
            accessibilityLabel="截取操作菜单"
            style={[
              styles.menu,
              {
                top: Math.max(8, menuTop),
                backgroundColor: mix(c.pop, 0.95),
                borderColor: c.hair,
              },
              Platform.OS === 'web'
                ? ({ backdropFilter: 'blur(22px)', WebkitBackdropFilter: 'blur(22px)' } as object)
                : null,
            ]}
          >
            {ACTIONS.map((action, idx) => (
              <Pressable
                key={action.id}
                testID={`reader-capture-action-${action.id}`}
                accessibilityRole="menuitem"
                accessibilityLabel={action.label}
                disabled={busy}
                onPress={() => onAction(action.id, crop)}
                style={[
                  styles.menuItem,
                  idx > 0 ? { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: c.hair } : null,
                  busy ? { opacity: 0.6 } : null,
                ]}
              >
                <Text
                  style={{
                    fontFamily: SONG,
                    fontSize: 13,
                    fontWeight: action.accent ? '700' : '500',
                    color: action.accent ? c.acc : c.ink,
                  }}
                >
                  {action.label}
                </Text>
              </Pressable>
            ))}
            <Pressable
              testID="reader-capture-cancel-btn"
              accessibilityRole="button"
              accessibilityLabel="退出截取"
              onPress={onCancel}
              style={[
                styles.menuItem,
                { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: c.hair },
              ]}
            >
              <Text style={{ fontFamily: SONG, fontSize: 13, color: c.ink3 }}>取消</Text>
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    zIndex: 45,
  },
  veil: {
    backgroundColor: 'rgba(8, 12, 10, 0.32)',
  },
  banner: {
    position: 'absolute',
    top: 12,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  cancelChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  selectionBox: {
    position: 'absolute',
    borderWidth: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(237, 209, 154, 0.14)',
  },
  handle: {
    position: 'absolute',
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: '#f6f2e8',
    borderWidth: 1.5,
  },
  menu: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    elevation: 8,
  },
  menuItem: {
    paddingHorizontal: 9,
    paddingVertical: 9,
  },
});
