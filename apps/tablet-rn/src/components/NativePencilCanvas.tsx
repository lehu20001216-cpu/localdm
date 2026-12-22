import { friction } from '../data/friction';
import { requireNativeViewManager } from 'expo-modules-core';
import React, { useMemo, useState, useSyncExternalStore } from 'react';
import { Platform, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { ExpoImageSource } from '../data/fakeAssets';
import { computeContainedPageRect, computeCoveredPageRect, DEFAULT_PAGE_ASPECT } from '../data/inkGeometry';
import { isNativePencilKitAvailable } from '../data/nativeBridge';
import type { DraftPaperStyle, NightMode } from '../data/models';
import type { InkStroke, ReaderNotes } from '../data/readerNotes';
import { FONT } from '../theme/fonts';
import { useTheme } from '../theme/ThemeContext';
import { NightFilterImage } from './NightFilterImage';
import { alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';

const noSubscription = () => () => {};
const strokePathCache = new WeakMap<InkStroke, string>();

function formatStrokePath(stroke: InkStroke): string | null {
  if (!stroke.points || stroke.points.length === 0) return null;
  const pts = stroke.points.filter((pt) => Number.isFinite(pt.x) && Number.isFinite(pt.y));
  if (pts.length === 0) return null;
  return pts.length === 1
    ? `M ${(pts[0]!.x * 400).toFixed(1)} ${(pts[0]!.y * 560).toFixed(1)} L ${(pts[0]!.x * 400 + 0.1).toFixed(1)} ${(pts[0]!.y * 560).toFixed(1)}`
    : pts
        .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${(pt.x * 400).toFixed(1)} ${(pt.y * 560).toFixed(1)}`)
        .join(' ');
}

function getCachedStrokePath(stroke: InkStroke): string | null {
  const cached = strokePathCache.get(stroke);
  if (cached !== undefined) return cached || null;
  const d = formatStrokePath(stroke);
  strokePathCache.set(stroke, d ?? '');
  return d;
}

function resolveSourceKey(src: ExpoImageSource | null | undefined): string {
  if (src == null) return '';
  if (typeof src === 'number') return String(src);
  if (typeof src === 'string') return src;
  if (typeof src === 'object' && 'uri' in src && typeof src.uri === 'string') return src.uri;
  return '';
}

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
  pageNum?: number;
  imageUrl?: string | null;
  placeholderUrl?: string | null;
  deviceHeader?: string | null;
  secretHeader?: string | null;
  backgroundStyle?: DraftPaperStyle | null;
  nightMode: NightMode;
  paperTone?: 'orig' | 'eye' | 'soft' | 'dark' | 'night';
  /** 仅画透明笔迹层，不画底图也不显示缺图占位（第三版 ReaderPage 的 ink.still / ink.canvas 用） */
  transparent?: boolean;
  eraseProgress?: number;
  zoomEnabled?: boolean;
  tapEnabled?: boolean;
  longPressEnabled?: boolean;
  dismissEnabled?: boolean;
  showToolPicker?: boolean;
  interactive?: boolean;
  contentFit?: 'cover' | 'contain';
  aspectRatio?: number;
  containerWidth?: number;
  containerHeight?: number;
  placeholderSource?: ExpoImageSource | null;
  fallbackStrokes?: readonly InkStroke[];
  fallbackDraftStroke?: InkStroke | null;
  inkNotes?: ReaderNotes;
  inkPage?: number;
  onReady?: () => void;
  onZoomChanged?: (zoomed: boolean) => void;
  onTap?: (locationX?: number) => void;
  allowFingerDrawing?: boolean;
  onEdgePage?: (direction: -1 | 1) => void;
  onLongPress?: () => void;
  onPencilTouch?: (finger?: boolean) => void;
  onDismissDragUpdate?: (dy: number) => void;
  onDismissDragEnd?: (velocityY: number) => void;
  onDrawingPresenceChanged?: (hasStrokes: boolean, pageKey?: string) => void;
  onImageSize?: (width: number, height: number) => void;
}

/**
 * 原生 PencilKit 画布（编译版 iPad 上只响应 Apple Pencil，手指管翻页与缩放）；
 * interactive=false 时切为轻量只读笔迹预览；
 * 在 Expo Go 或 Web 缺少原生模块时自动回落为普通图像 + SVG 笔迹叠加层，并按 contentFit 严格对齐坐标系。
 */
export function NativePencilCanvas({
  sessionKey,
  roleId,
  pageKey,
  pageNum,
  imageUrl,
  placeholderUrl,
  deviceHeader,
  secretHeader,
  backgroundStyle,
  nightMode,
  paperTone = 'orig',
  transparent = false,
  eraseProgress = 0,
  zoomEnabled = true,
  tapEnabled = false,
  longPressEnabled = false,
  dismissEnabled = false,
  showToolPicker = false,
  interactive = true,
  contentFit = 'cover',
  aspectRatio,
  containerWidth = 0,
  containerHeight = 0,
  placeholderSource,
  fallbackStrokes = [],
  fallbackDraftStroke = null,
  inkNotes,
  inkPage,
  onReady,
  onZoomChanged,
  onTap,
  allowFingerDrawing = false,
  onEdgePage,
  onLongPress,
  onPencilTouch,
  onDismissDragUpdate,
  onDismissDragEnd,
  onDrawingPresenceChanged,
  onImageSize,
}: NativePencilCanvasProps) {
  const draft = useSyncExternalStore(
    NativePencilView ? noSubscription : inkNotes?.subscribeDraft ?? noSubscription,
    () => inkNotes && inkPage !== undefined ? inkNotes.draftFor(inkPage) : fallbackDraftStroke,
  );
  const erasePreview = useSyncExternalStore(
    NativePencilView ? noSubscription : inkNotes?.subscribeDraft ?? noSubscription,
    () => inkPage !== undefined ? inkNotes?.erasePreviewFor?.(inkPage) ?? null : null,
  );
  const committedStrokes = erasePreview ?? fallbackStrokes;
  const committedPathNodes = useMemo(
    () =>
      committedStrokes.map((s, idx) => {
        const d = getCachedStrokePath(s);
        if (!d) return null;
        const strokeWidth = Number.isFinite(s.width) && s.width > 0 ? Math.max(1.5, s.width * 400) : 1.5;
        return (
          <Path
            key={idx}
            d={d}
            stroke={s.color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        );
      }),
    [committedStrokes],
  );
  const draftPathNode = useMemo(() => {
    if (erasePreview || !draft) return null;
    const d = formatStrokePath(draft);
    if (!d) return null;
    const strokeWidth = Number.isFinite(draft.width) && draft.width > 0 ? Math.max(1.5, draft.width * 400) : 1.5;
    return (
      <Path
        key="draft"
        d={d}
        stroke={draft.color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    );
  }, [erasePreview, draft]);
  const palette = useTheme();
  const [boxSize, setBoxSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [failedSourceKey, setFailedSourceKey] = useState<string | null>(null);
  const fallbackUri = placeholderUrl || imageUrl || null;
  const fallbackHeaders =
    deviceHeader || secretHeader
      ? {
          ...(deviceHeader ? { 'X-LocalDm-Device': deviceHeader } : {}),
          ...(secretHeader ? { 'X-LocalDm-Secret': secretHeader } : {}),
        }
      : undefined;
  const resolvedFallbackSource: ExpoImageSource | null =
    placeholderSource ??
    (fallbackUri ? { uri: fallbackUri, ...(fallbackHeaders ? { headers: fallbackHeaders } : {}) } : null);
  const nativeSourceKey = resolveSourceKey(placeholderSource);
  const fallbackSourceKey = resolveSourceKey(resolvedFallbackSource);
  const isNativeSourceFailed = Boolean(nativeSourceKey && failedSourceKey === nativeSourceKey);
  const hasVisibleNativePlaceholder = Boolean(placeholderSource && !isNativeSourceFailed);
  const isFallbackSourceFailed = Boolean(fallbackSourceKey && failedSourceKey === fallbackSourceKey);
  const hasVisibleFallbackPlaceholder = Boolean(resolvedFallbackSource && !isFallbackSourceFailed);
  const fallbackPaperInk =
    paperTone === 'dark' || paperTone === 'night' ? palette.ink2 : palette.paperInk;

  const renderMissingPageFallback = (failed: boolean) => {
    if (!Text) return null;
    return (
      <View testID="reader-page-fallback" pointerEvents="none" style={styles.missingFallback}>
        {typeof pageNum === 'number' && pageNum > 0 ? (
          <Text style={[styles.missingNum, { color: fallbackPaperInk, fontFamily: FONT.serif }, FONT.tabularNums]}>
            {pageNum}
          </Text>
        ) : null}
        <Text style={[styles.missingHint, { color: fallbackPaperInk, fontFamily: FONT.serif }]}>
          {failed ? '页面图片未能载入' : '正在载入页面'}
        </Text>
      </View>
    );
  };

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 1 && height > 1 && (Math.abs(width - boxSize.w) > 0.5 || Math.abs(height - boxSize.h) > 0.5)) {
      setBoxSize({ w: width, h: height });
    }
  };

  if (NativePencilView) {
    const NativeComp = NativePencilView;
    return (
      <View style={styles.fill} pointerEvents={interactive ? 'auto' : 'none'}>
        {!transparent && !backgroundStyle && hasVisibleNativePlaceholder ? (
          <NightFilterImage
            source={placeholderSource ?? null}
            nightMode={nightMode}
            paperTone={paperTone === 'night' ? 'dark' : paperTone === 'soft' ? 'orig' : paperTone}
            contentFit={contentFit}
            onError={() => setFailedSourceKey(nativeSourceKey || '__error__')}
            onImageSize={onImageSize}
            style={StyleSheet.absoluteFill}
          />
        ) : !transparent && !backgroundStyle && !imageUrl ? (
          renderMissingPageFallback(isNativeSourceFailed)
        ) : null}
        <NativeComp
          style={StyleSheet.absoluteFill}
          sessionKey={sessionKey}
          roleId={roleId}
          pageKey={pageKey}
          imageUrl={transparent ? '' : (imageUrl ?? '')}
          placeholderUrl={transparent ? '' : (placeholderUrl ?? '')}
          deviceHeader={deviceHeader ?? ''}
          secretHeader={secretHeader ?? ''}
          backgroundStyle={backgroundStyle ?? ''}
          nightMode={nightMode}
          zoomEnabled={zoomEnabled}
          tapEnabled={tapEnabled}
          longPressEnabled={longPressEnabled}
          dismissEnabled={dismissEnabled}
          showToolPicker={showToolPicker}
          interactive={interactive}
          contentFit={contentFit}
          aspectRatio={aspectRatio ?? 0}
          onReady={() => onReady?.()}
          onZoomChanged={(e: { nativeEvent?: { zoomed?: boolean } }) =>
            onZoomChanged?.(e.nativeEvent?.zoomed === true)
          }
          allowFingerDrawing={allowFingerDrawing && interactive}
          onTap={(e: { nativeEvent?: { x?: number } }) => onTap?.(e.nativeEvent?.x)}
          onEdgePage={(e: { nativeEvent?: { direction?: number; pageKey?: string } }) => {
            const event = e.nativeEvent;
            if (event?.pageKey === pageKey && (event.direction === 1 || event.direction === -1)) {
              onEdgePage?.(event.direction);
            }
          }}
          onLongPress={() => onLongPress?.()}
          onSecondFingerCancellation={() => friction.cancelInk()}
          onPencilTouch={(e: { nativeEvent?: { finger?: boolean } }) => onPencilTouch?.(e.nativeEvent?.finger === true)}
          onDismissDragUpdate={(e: { nativeEvent?: { dy?: number } }) => {
            if (typeof e.nativeEvent?.dy === 'number') onDismissDragUpdate?.(e.nativeEvent.dy);
          }}
          onDismissDragEnd={(e: { nativeEvent?: { velocityY?: number } }) => {
            onDismissDragEnd?.(e.nativeEvent?.velocityY ?? 0);
          }}
          onDrawingPresenceChanged={(e: { nativeEvent?: { pageKey?: string; hasStrokes?: boolean } }) => {
            const event = e.nativeEvent;
            if (!event || typeof event.hasStrokes !== 'boolean') return;
            if (event.pageKey && event.pageKey !== pageKey) return;
            if (inkNotes && inkPage !== undefined) {
              inkNotes.setNativePageAnnotated?.(inkPage, event.hasStrokes);
            }
            onDrawingPresenceChanged?.(event.hasStrokes, event.pageKey ?? pageKey);
          }}
        />
      </View>
    );
  }

  // Fallback：Expo Go / Web / Android
  const hasVisibleStrokes = committedStrokes.length > 0 || Boolean(draftPathNode);
  const eraseCut = Math.min(100, Math.round(eraseProgress * 116));
  const eraseMaskStyle =
    Platform.OS === 'web' && eraseProgress > 0
      ? ({
          WebkitMaskImage: `linear-gradient(to top, transparent ${Math.max(0, eraseCut - 14)}%, ${APP_COLORS.black} ${eraseCut}%)`,
          maskImage: `linear-gradient(to top, transparent ${Math.max(0, eraseCut - 14)}%, ${APP_COLORS.black} ${eraseCut}%)`,
        } as unknown as Record<string, unknown>)
      : null;

  const resolvedW = boxSize.w > 1 ? boxSize.w : containerWidth;
  const resolvedH = boxSize.h > 1 ? boxSize.h : containerHeight;
  const pageRect =
    !backgroundStyle && resolvedW > 1 && resolvedH > 1
      ? contentFit === 'cover'
        ? computeCoveredPageRect(resolvedW, resolvedH, aspectRatio ?? DEFAULT_PAGE_ASPECT)
        : computeContainedPageRect(resolvedW, resolvedH, aspectRatio ?? DEFAULT_PAGE_ASPECT)
      : null;

  const svgContainerStyle = pageRect
    ? {
        position: 'absolute' as const,
        left: pageRect.x,
        top: pageRect.y,
        width: pageRect.width,
        height: pageRect.height,
      }
    : StyleSheet.absoluteFill;

  return (
    <View
      style={styles.fill}
      pointerEvents={interactive ? 'auto' : 'none'}
      onLayout={!backgroundStyle ? handleLayout : undefined}
    >
      {transparent ? null : backgroundStyle ? (
        <DraftPaperPattern styleType={backgroundStyle} isDark={palette.isDark} />
      ) : hasVisibleFallbackPlaceholder ? (
        <NightFilterImage
          source={resolvedFallbackSource}
          nightMode={nightMode}
          paperTone={paperTone === 'night' ? 'dark' : paperTone === 'soft' ? 'orig' : paperTone}
          contentFit={contentFit}
          onError={() => setFailedSourceKey(fallbackSourceKey || '__error__')}
          onImageSize={onImageSize}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        renderMissingPageFallback(isFallbackSourceFailed)
      )}
      {hasVisibleStrokes ? (
        <View
          pointerEvents="none"
          style={[
            svgContainerStyle,
            { opacity: Platform.OS !== 'web' ? Math.min(1, Math.max(0, 1 - eraseProgress)) : 1 },
            eraseMaskStyle as never,
          ]}
        >
          <Svg
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            viewBox="0 0 400 560"
            preserveAspectRatio="none"
          >
            {committedPathNodes}
            {draftPathNode}
          </Svg>
        </View>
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
  const lineColor = isDark ? designAlpha(APP_COLORS.white, 0.08) : designAlpha(APP_COLORS.dayInk2, 0.12);
  const rows = Array.from({ length: 22 }, (_, i) => i);
  const cols = Array.from({ length: 16 }, (_, i) => i);
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: isDark ? designAlpha(APP_COLORS.nightBg, 0.55) : designAlpha(APP_COLORS.dayPanel, 0.85) },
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
  missingFallback: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  missingNum: {
    fontSize: 34,
    fontWeight: '500',
    opacity: 0.42,
  },
  missingHint: {
    fontSize: 15,
    fontWeight: '500',
    opacity: 0.52,
  },
});
