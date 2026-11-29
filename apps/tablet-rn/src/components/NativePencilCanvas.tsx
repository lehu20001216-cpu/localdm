import { requireNativeViewManager } from 'expo-modules-core';
import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { ExpoImageSource } from '../data/fakeAssets';
import { isNativePencilKitAvailable } from '../data/nativeBridge';
import type { DraftPaperStyle, NightMode } from '../data/models';
import type { InkStroke } from '../data/readerNotes';
import { useTheme } from '../theme/ThemeContext';
import { NightFilterImage } from './NightFilterImage';

let NativePencilView: React.ComponentType<Record<string, unknown>> | null = null;
if (Platform.OS === 'ios' && isNativePencilKitAvailable()) {
  try {
    NativePencilView = requireNativeViewManager('LocalDmPencilKit');
  } catch {
    NativePencilView = null;
  }
}

export interface NativePencilCanvasProps {
  sessionKey: string;
  roleId: string;
  pageKey: string;
  imageUrl?: string | null;
  deviceHeader?: string | null;
  secretHeader?: string | null;
  backgroundStyle?: DraftPaperStyle | null;
  nightMode: NightMode;
  zoomEnabled?: boolean;
  tapEnabled?: boolean;
  longPressEnabled?: boolean;
  dismissEnabled?: boolean;
  showToolPicker?: boolean;
  placeholderSource?: ExpoImageSource | null;
  fallbackStrokes?: readonly InkStroke[];
  fallbackDraftStroke?: InkStroke | null;
  onReady?: () => void;
  onZoomChanged?: (zoomed: boolean) => void;
  onTap?: () => void;
  onLongPress?: () => void;
  onPencilTouch?: () => void;
  onDismissDragUpdate?: (dy: number) => void;
  onDismissDragEnd?: (velocityY: number) => void;
}

/**
 * 原生 PencilKit 画布（编译版 iPad 上只响应 Apple Pencil，手指管翻页与缩放）；
 * 在 Expo Go 或 Web 缺少原生模块时自动回落为普通图像 + SVG 笔迹叠加层，保证界面与手势可用。
 */
export function NativePencilCanvas({
  sessionKey,
  roleId,
  pageKey,
  imageUrl,
  deviceHeader,
  secretHeader,
  backgroundStyle,
  nightMode,
  zoomEnabled = true,
  tapEnabled = false,
  longPressEnabled = false,
  dismissEnabled = false,
  showToolPicker = false,
  placeholderSource,
  fallbackStrokes = [],
  fallbackDraftStroke = null,
  onReady,
  onZoomChanged,
  onTap,
  onLongPress,
  onPencilTouch,
  onDismissDragUpdate,
  onDismissDragEnd,
}: NativePencilCanvasProps) {
  const palette = useTheme();

  if (NativePencilView) {
    const NativeComp = NativePencilView;
    return (
      <View style={styles.fill}>
        {placeholderSource ? (
          <NightFilterImage
            source={placeholderSource}
            nightMode={nightMode}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <NativeComp
          style={StyleSheet.absoluteFill}
          sessionKey={sessionKey}
          roleId={roleId}
          pageKey={pageKey}
          imageUrl={imageUrl ?? ''}
          deviceHeader={deviceHeader ?? ''}
          secretHeader={secretHeader ?? ''}
          backgroundStyle={backgroundStyle ?? ''}
          nightMode={nightMode}
          zoomEnabled={zoomEnabled}
          tapEnabled={tapEnabled}
          longPressEnabled={longPressEnabled}
          dismissEnabled={dismissEnabled}
          showToolPicker={showToolPicker}
          onReady={() => onReady?.()}
          onZoomChanged={(e: { nativeEvent?: { zoomed?: boolean } }) =>
            onZoomChanged?.(e.nativeEvent?.zoomed === true)
          }
          onTap={() => onTap?.()}
          onLongPress={() => onLongPress?.()}
          onPencilTouch={() => onPencilTouch?.()}
          onDismissDragUpdate={(e: { nativeEvent?: { dy?: number } }) => {
            if (typeof e.nativeEvent?.dy === 'number') onDismissDragUpdate?.(e.nativeEvent.dy);
          }}
          onDismissDragEnd={(e: { nativeEvent?: { velocityY?: number } }) => {
            onDismissDragEnd?.(e.nativeEvent?.velocityY ?? 0);
          }}
        />
      </View>
    );
  }

  // Fallback：Expo Go / Web
  const strokes = fallbackDraftStroke ? [...fallbackStrokes, fallbackDraftStroke] : fallbackStrokes;
  return (
    <View style={styles.fill}>
      {backgroundStyle ? (
        <DraftPaperPattern styleType={backgroundStyle} isDark={palette.isDark} />
      ) : placeholderSource ? (
        <NightFilterImage
          source={placeholderSource}
          nightMode={nightMode}
          contentFit="cover"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {strokes.length > 0 ? (
        <Svg
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          viewBox="0 0 1000 1400"
          preserveAspectRatio="none"
        >
          {strokes.map((s, idx) => {
            if (s.points.length === 0) return null;
            const d = s.points
              .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${(pt.x * 1000).toFixed(1)} ${(pt.y * 1400).toFixed(1)}`)
              .join(' ');
            return (
              <Path
                key={idx}
                d={d}
                stroke={s.color}
                strokeWidth={Math.max(2, s.width * 1000)}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            );
          })}
        </Svg>
      ) : null}
    </View>
  );
}

function DraftPaperPattern({
  styleType,
  isDark,
}: {
  styleType: DraftPaperStyle;
  isDark: boolean;
}) {
  const lineColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(90,70,55,0.12)';
  const rows = Array.from({ length: 22 }, (_, i) => i);
  const cols = Array.from({ length: 16 }, (_, i) => i);
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: isDark ? 'rgba(24, 14, 17, 0.55)' : 'rgba(255, 252, 246, 0.85)' },
      ]}
    >
      {styleType === 'lined' || styleType === 'grid'
        ? rows.map((r) => (
            <View
              key={`r-${r}`}
              style={{
                position: 'absolute',
                left: 0,
                right: 0,
                top: (r + 1) * 34,
                height: 1,
                backgroundColor: lineColor,
              }}
            />
          ))
        : null}
      {styleType === 'grid'
        ? cols.map((c) => (
            <View
              key={`c-${c}`}
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: (c + 1) * 34,
                width: 1,
                backgroundColor: lineColor,
              }}
            />
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    width: '100%',
    height: '100%',
    overflow: 'hidden',
  },
});
