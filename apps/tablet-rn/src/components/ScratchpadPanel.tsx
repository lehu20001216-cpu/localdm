import * as Haptics from 'expo-haptics';
import React, { useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Path, Pattern, Rect } from 'react-native-svg';
import { useAppState } from '../data/AppStateContext';
import { scratchInkKey } from '../data/androidScratchInk';
import { DRAFT_PAPER_LABELS } from '../data/models';
import { isNativePencilKitAvailable, PencilKitBridge } from '../data/nativeBridge';
import { useTheme } from '../theme/ThemeContext';
import { FONT, SHAPE } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { AndroidScratchCanvas } from './AndroidScratchCanvas';
import { GlassModal } from './GlassModal';
import { NativePencilCanvas } from './NativePencilCanvas';
import { StylusInkOverlay } from './StylusInkOverlay';
import { COLORS, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';
import { designAnimation } from '../theme/designAnimation';
import { MotionView } from '../theme/cssMotion';
import { useAppReducedMotion } from '../theme/motion';

const FIXED_PAD_W = 540;
const FIXED_PAD_H = 560;

/**
 * 随手草稿面板（t4s2）：
 * - 顶部页签（第 N 张）+ 圆角 ＋ 按钮（新加张弹出）
 * - 22px 间距点阵画纸，内部固定 540px 画布坐标系，拖宽抽屉不拉伸既有笔迹
 * - 原生 iPad / Android 上保留 Apple Pencil / Ink 画布，Web 上支持鼠标直接绘笔
 */
export function ScratchpadPanel({ drawerWidthPx }: { drawerWidthPx?: number } = {}) {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const { width: winW } = useWindowDimensions();
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [, setLocalTick] = useState(0);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const padRef = useRef<any>(null);
  const pageKey = `scratch_${app.scratchpadPage}`;
  const paperStyle = app.scratchpadStyleFor(app.scratchpadPage);
  const styleLabel = DRAFT_PAPER_LABELS[paperStyle] ?? '空白';
  const nativeAvailable = isNativePencilKitAvailable();
  const resolvedW = Math.round(drawerWidthPx ?? winW * app.scratchPanelFraction);
  const activeTabMotion = useMemo(
    () => designAnimation('t4s2pop', '#t4s2 .stab.pop', { reducedMotion }),
    [app.scratchpadPage, reducedMotion],
  );

  const savedStrokes = app.readerNotes?.scratchStrokesFor?.(app.scratchpadPage) ?? [];
  const draftStroke = app.readerNotes?.scratchDraftFor?.(app.scratchpadPage) ?? null;
  const allStrokes = draftStroke ? [...savedStrokes, draftStroke] : savedStrokes;

  const dotColor = palette.isDark ? designAlpha(APP_COLORS.white, 0.11) : designAlpha(COLORS.night.text, 0.14);
  const padBg = palette.isDark ? designAlpha(APP_COLORS.tint12080B, 0.56) : designAlpha(APP_COLORS.tintFFFCF6, 0.72);

  const resolveFixedCoords = (e: { nativeEvent?: { locationX?: number; locationY?: number; pageX?: number; pageY?: number } }) => {
    const ne = e?.nativeEvent;
    if (Platform.OS === 'web' && typeof ne?.pageX === 'number' && typeof ne?.pageY === 'number') {
      const el = padRef.current as unknown as { getBoundingClientRect?: () => { left: number; top: number; height: number } } | null;
      const r = el?.getBoundingClientRect?.();
      if (r) {
        return {
          x: Math.max(0, Math.min(FIXED_PAD_W, ne.pageX - r.left)),
          y: Math.max(0, Math.min(FIXED_PAD_H, ne.pageY - r.top)),
        };
      }
    }
    return {
      x: Math.max(0, Math.min(FIXED_PAD_W, ne?.locationX ?? 0)),
      y: Math.max(0, Math.min(FIXED_PAD_H, ne?.locationY ?? 0)),
    };
  };

  return (
    <>
      <View style={styles.root}>
        <View style={styles.header}>
          {Array.from({ length: app.scratchpadPageCount }, (_, i) => i + 1).map((p) => {
            const active = app.scratchpadPage === p;
            return (
              <MotionView
                key={p}
                testID={`scratch-tab-motion-${p}`}
                style={active ? activeTabMotion : null}
              >
                <Pressable
                  testID={`scratch-tab-${p}`}
                  onPress={() => {
                    playSfx('tap');
                    if (Platform.OS !== 'web') void Haptics.selectionAsync();
                    app.setScratchpadPage(p);
                  }}
                  style={[
                    styles.tabPill,
                    active
                      ? {
                          borderColor: palette.brass,
                          borderWidth: 1.5,
                          backgroundColor: palette.isDark
                            ? designAlpha(COLORS.night.brass, 0.12)
                            : designAlpha(COLORS.night.accent, 0.08),
                        }
                      : {
                          borderColor: palette.line,
                          borderWidth: 1,
                          backgroundColor: 'transparent',
                        },
                  ]}
                >
                  <Text
                    style={[
                      styles.tabText,
                      { color: active ? palette.ink : palette.ink3, fontFamily: FONT.sans },
                      FONT.tabularNums,
                    ]}
                  >
                    第 {p} 张
                  </Text>
                </Pressable>
              </MotionView>
            );
          })}
          <Pressable
            testID="scratch-add-page"
            accessibilityLabel="新增草稿纸"
            onPress={() => {
              playSfx('tap');
              if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              app.addScratchpadPage();
            }}
            style={[
              styles.addBtn,
              { borderColor: palette.line, backgroundColor: palette.inkFaint },
            ]}
          >
            <Text style={{ color: palette.ink2, fontSize: 16, lineHeight: 18 }}>+</Text>
          </Pressable>
        </View>

        <View
          ref={padRef}
          style={[
            styles.paper,
            { borderColor: palette.line, backgroundColor: padBg },
            Platform.OS === 'web'
              ? ({
                  backgroundImage: `radial-gradient(circle, ${dotColor} 1px, transparent 1px)`,
                  backgroundSize: '22px 22px',
                  backgroundPosition: '11px 11px',
                } as unknown as Record<string, unknown>)
              : null,
          ]}
          onStartShouldSetResponder={() => !nativeAvailable && Platform.OS !== 'android'}
          onMoveShouldSetResponder={() => !nativeAvailable && Platform.OS !== 'android'}
          onResponderGrant={(e) => {
            if (nativeAvailable || Platform.OS === 'android') return;
            const pt = resolveFixedCoords(e);
            app.readerNotes?.beginScratchStroke?.(
              app.scratchpadPage,
              pt.x,
              pt.y,
              FIXED_PAD_W,
              FIXED_PAD_H,
              palette.isDark ? COLORS.night.ink : APP_COLORS.tint261718,
            );
            setLocalTick((v) => v + 1);
          }}
          onResponderMove={(e) => {
            if (nativeAvailable || Platform.OS === 'android') return;
            const pt = resolveFixedCoords(e);
            app.readerNotes?.extendScratchStroke?.(pt.x, pt.y, FIXED_PAD_W, FIXED_PAD_H);
            setLocalTick((v) => v + 1);
          }}
          onResponderRelease={() => {
            if (nativeAvailable || Platform.OS === 'android') return;
            app.readerNotes?.endScratchStroke?.();
            setLocalTick((v) => v + 1);
          }}
        >
          {Platform.OS !== 'web' && !nativeAvailable && Platform.OS !== 'android' ? (
            <Svg pointerEvents="none" style={StyleSheet.absoluteFill}>
              <Pattern id="padDots" width="22" height="22" patternUnits="userSpaceOnUse">
                <Circle cx="11" cy="11" r="1" fill={dotColor} />
              </Pattern>
              <Rect x="0" y="0" width="100%" height="100%" fill="url(#padDots)" />
            </Svg>
          ) : null}

          {nativeAvailable ? (
            <NativePencilCanvas
              sessionKey={app.pencilSessionKey}
              roleId={app.pencilRoleKey}
              pageKey={pageKey}
              backgroundStyle={paperStyle}
              nightMode={app.night}
              zoomEnabled
              showToolPicker={app.pencilToolPickerVisible}
            />
          ) : Platform.OS === 'android' ? (
            <AndroidScratchCanvas
              key={scratchInkKey(app.pencilSessionKey, app.pencilRoleKey, pageKey)}
              storageKey={scratchInkKey(app.pencilSessionKey, app.pencilRoleKey, pageKey)}
            />
          ) : allStrokes.length > 0 ? (
            <View pointerEvents="none" style={styles.fixedInkStage}>
              <Svg
                width={FIXED_PAD_W}
                height={FIXED_PAD_H}
                viewBox={`0 0 ${FIXED_PAD_W} ${FIXED_PAD_H}`}
              >
                {allStrokes.map((s, idx) => {
                  if (!s.points || s.points.length === 0) return null;
                  const d = s.points.length === 1
                    ? `M ${(s.points[0]!.x * FIXED_PAD_W).toFixed(1)} ${(s.points[0]!.y * FIXED_PAD_H).toFixed(1)} L ${(s.points[0]!.x * FIXED_PAD_W + 0.1).toFixed(1)} ${(s.points[0]!.y * FIXED_PAD_H).toFixed(1)}`
                    : s.points
                        .map(
                          (pt, i) =>
                            `${i === 0 ? 'M' : 'L'} ${(pt.x * FIXED_PAD_W).toFixed(1)} ${(pt.y * FIXED_PAD_H).toFixed(1)}`,
                        )
                        .join(' ');
                  return (
                    <Path
                      key={idx}
                      d={d}
                      stroke={s.color}
                      strokeWidth={Math.max(1.8, s.width * FIXED_PAD_W)}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill="none"
                    />
                  );
                })}
              </Svg>
            </View>
          ) : null}

          {!nativeAvailable && Platform.OS !== 'android' && Platform.OS !== 'web' ? (
            <StylusInkOverlay
              testID="scratch-stylus-ink-pad"
              onStrokeStart={(x, y) => {
                if ((app.readerNotes?.tool ?? 'off') === 'off') {
                  app.readerNotes?.selectTool?.('pen');
                }
                app.readerNotes?.beginScratchStroke?.(
                  app.scratchpadPage,
                  Math.max(0, Math.min(FIXED_PAD_W, x)),
                  Math.max(0, Math.min(FIXED_PAD_H, y)),
                  FIXED_PAD_W,
                  FIXED_PAD_H,
                  palette.isDark ? COLORS.night.ink : APP_COLORS.tint261718,
                );
                setLocalTick((v) => v + 1);
              }}
              onStrokeMove={(x, y) => {
                app.readerNotes?.extendScratchStroke?.(
                  Math.max(0, Math.min(FIXED_PAD_W, x)),
                  Math.max(0, Math.min(FIXED_PAD_H, y)),
                  FIXED_PAD_W,
                  FIXED_PAD_H,
                );
                setLocalTick((v) => v + 1);
              }}
              onStrokeEnd={() => {
                app.readerNotes?.endScratchStroke?.();
                setLocalTick((v) => v + 1);
              }}
            />
          ) : null}
        </View>

        {nativeAvailable ? (
          <View style={styles.nativeTools}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={app.pencilToolPickerVisible ? '收起笔盒' : '呼出笔盒'}
              hitSlop={8}
              onPress={() => app.setPencilToolPickerVisible(!app.pencilToolPickerVisible)}
            >
              <Text style={{ color: palette.brass, fontSize: 13 }}>
                {app.pencilToolPickerVisible ? '收起笔盒' : '呼出笔盒'}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="撤销草稿笔画"
              hitSlop={8}
              onPress={() => void PencilKitBridge.undo(pageKey)}
            >
              <Text style={{ color: palette.ink2, fontSize: 13 }}>撤销</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="重做草稿笔画"
              hitSlop={8}
              onPress={() => void PencilKitBridge.redo(pageKey)}
            >
              <Text style={{ color: palette.ink2, fontSize: 13 }}>重做</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="清空草稿纸"
              hitSlop={8}
              onPress={() => setConfirmClearOpen(true)}
            >
              <Text style={{ color: palette.warn, fontSize: 13 }}>清空</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.pfoot}>
          <Text style={[styles.footText, { color: palette.ink3, fontFamily: FONT.sans }, FONT.tabularNums]}>
            第 {app.scratchpadPage} 张 · {styleLabel}
          </Text>
          <Text style={[styles.footText, { color: palette.ink3, fontFamily: FONT.sans }, FONT.tabularNums]}>
            {resolvedW} px
          </Text>
        </View>
      </View>

      <GlassModal
        visible={confirmClearOpen}
        variant="dialog"
        onClose={() => setConfirmClearOpen(false)}
      >
        <Text style={[styles.dlgTitle, { color: palette.ink }]}>清空第 {app.scratchpadPage} 张草稿？</Text>
        <Text style={[styles.dlgBody, { color: palette.ink2 }]}>清空后无法撤销。</Text>
        <View style={styles.dlgBtns}>
          <Pressable
            onPress={() => setConfirmClearOpen(false)}
            style={[styles.dlgBtn, { borderColor: palette.line, borderWidth: 1 }]}
          >
            <Text style={{ color: palette.ink2, fontSize: 15 }}>取消</Text>
          </Pressable>
          <Pressable
            onPress={() => {
              setConfirmClearOpen(false);
              void PencilKitBridge.clearPage(app.pencilSessionKey, app.pencilRoleKey, pageKey);
            }}
            style={[styles.dlgBtn, { backgroundColor: palette.warn }]}
          >
            <Text style={{ color: APP_COLORS.white, fontSize: 15, fontWeight: '600' }}>清空</Text>
          </Pressable>
        </View>
      </GlassModal>
    </>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
    flexWrap: 'wrap',
  },
  tabPill: {
    height: 30,
    paddingHorizontal: 14,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabText: {
    fontSize: 13,
    fontWeight: '400',
  },
  addBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  paper: {
    flex: 1,
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  fixedInkStage: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: FIXED_PAD_W,
    height: FIXED_PAD_H,
  },
  nativeTools: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingTop: 10,
  },
  pfoot: {
    paddingTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footText: {
    fontSize: 12,
  },
  dlgTitle: {
    fontSize: 21,
    fontWeight: '500',
    textAlign: 'center',
    marginBottom: 8,
  },
  dlgBody: {
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 22,
  },
  dlgBtns: {
    flexDirection: 'row',
    gap: 10,
  },
  dlgBtn: {
    flex: 1,
    height: 44,
    borderRadius: SHAPE.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
