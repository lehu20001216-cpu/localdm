import * as Haptics from 'expo-haptics';
import { BlurView } from 'expo-blur';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { GlassSurface } from '../components/GlassSurface';
import { HoldButton } from '../components/HoldButton';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { roleIntroImageSource } from '../data/pageImages';
import type { Role } from '../data/models';
import { useTheme } from '../theme/ThemeContext';
import { safeWithDelay, useAppReducedMotion } from '../theme/motion';
import { FONT, MOTION } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { COLORS, alpha as designAlpha, del, dur } from '../theme/design';
import { EASE, timing } from '../theme/designEasing';
import { APP_MOTION } from '../theme/appMotion';
import { APP_COLORS } from '../theme/appColors';

const ORDINALS = ['壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖', '拾', '拾壹', '拾贰'];

const POSTER_PALETTES: readonly [string, string][] = [
  [APP_COLORS.tint3F6474, APP_COLORS.tint1B2C34],
  [APP_COLORS.tint5A3A34, APP_COLORS.tint24130F],
  [APP_COLORS.tint8A3A36, APP_COLORS.tint3A1414],
  [APP_COLORS.tint5B4A7A, APP_COLORS.tint251D38],
  [APP_COLORS.tint4A6650, APP_COLORS.tint1B2A1F],
  [APP_COLORS.tint7A6648, APP_COLORS.tint2E2618],
];

const RELEASE_SEAT_PALETTES: readonly [string, string][] = [
  [APP_COLORS.tint6B2332, APP_COLORS.tint280B12],
  [APP_COLORS.tint614223, APP_COLORS.tint26180B],
  [COLORS.night.accent, APP_COLORS.tint3B1219],
  [APP_COLORS.tint294957, APP_COLORS.tint0E1B22],
  [APP_COLORS.tint483358, APP_COLORS.tint1B1224],
  [APP_COLORS.tint3B4A38, APP_COLORS.tint141C13],
];

const CLAIM_RING_CIRC = 60;

/**
 * 选角页面：对齐 sF（横屏 6 席一排）、t2s1（竖屏 2×3 网格）、t2s2（底升玻璃人物介绍抽屉）。
 * 去掉「暂无人物图」「可以选」「›」等杂讯与二次确认弹窗，改为按住认领并触发翻转亮起数字的沉浸反馈。
 */
export function RolePickScreen() {
  const app = useAppState();
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const { width: winW, height: winH } = useWindowDimensions();
  const isPortrait = winW < 900;

  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const topPad = insets.top > 0 ? insets.top + 14 : isPortrait ? 24 : 36;
  const sidePad = isPortrait ? 24 : 36;
  const roles = app.catalog.roles;

  const firstFree = useMemo(
    () => roles.find((r) => app.ownsOrFree(r.roleId))?.roleId ?? roles[0]?.roleId ?? null,
    [roles, app.catalog.claimedRoles, app.catalog.mine],
  );
  const [selectedId, setSelectedId] = useState<string | null>(firstFree);
  const [introOpen, setIntroOpen] = useState(false);
  const [introImageFailed, setIntroImageFailed] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [holdProg, setHoldProg] = useState(0);

  const [wonRoleId, setWonRoleId] = useState<string | null>(null);
  const [lit, setLit] = useState<boolean>(false);
  const [cardCenters, setCardCenters] = useState<Record<string, { x: number; y: number }>>({});
  const claimTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const afterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (app.releasedRoleId) {
      setSelectedId(app.releasedRoleId);
    }
  }, [app.releasedRoleId]);

  useEffect(() => {
    return () => {
      if (claimTimerRef.current) clearTimeout(claimTimerRef.current);
      if (afterTimerRef.current) clearTimeout(afterTimerRef.current);
    };
  }, []);

  const selectedRole =
    roles.find((r) => r.roleId === (wonRoleId ?? selectedId)) ??
    roles.find((r) => r.roleId === firstFree) ??
    roles[0] ??
    null;

  const selectedIndex = selectedRole ? Math.max(0, roles.findIndex((r) => r.roleId === selectedRole.roleId)) : 0;
  const introImageSource =
    introOpen && selectedRole?.publicImageUrl
      ? resolveImageSource(roleIntroImageSource(app, selectedRole.roleId, selectedRole.publicImageUrl))
      : null;

  const selectedTaken = selectedRole ? !app.ownsOrFree(selectedRole.roleId) : true;
  const isWon = wonRoleId !== null;

  const wonOpacity = useSharedValue(isWon ? 0 : 1);
  const afterOpacity = useSharedValue(lit ? 1 : 0);
  const afterBarProg = useSharedValue(lit ? 1 : 0);

  useEffect(() => {
    if (isWon) {
      wonOpacity.value = reducedMotion ? 0 : withTiming(0, timing('common.settle400'));
    } else {
      wonOpacity.value = 1;
    }
  }, [isWon, reducedMotion, wonOpacity]);

  useEffect(() => {
    if (lit) {
      if (reducedMotion) {
        afterOpacity.value = 1;
        afterBarProg.value = 1;
        return;
      }
      afterOpacity.value = withTiming(1, APP_MOTION.afterRevealFade);
      afterBarProg.value = withTiming(1, APP_MOTION.barFill);
    } else {
      afterOpacity.value = 0;
      afterBarProg.value = 0;
    }
  }, [afterBarProg, afterOpacity, lit, reducedMotion]);

  const fadeOutStyle = useAnimatedStyle(() => ({
    opacity: wonOpacity.value,
    transform: [{ translateY: (1 - wonOpacity.value) * 20 }],
  }));

  const afterStyle = useAnimatedStyle(() => ({
    opacity: afterOpacity.value,
  }));

  const afterBarStyle = useAnimatedStyle(() => ({
    width: `${Math.round(afterBarProg.value * 100)}%`,
  }));

  // 人物介绍底升抽屉动画 (t2s2)
  const drawerProg = useSharedValue(introOpen ? 1 : 0);
  useEffect(() => {
    if (reducedMotion) {
      drawerProg.value = introOpen ? 1 : 0;
      return;
    }
    drawerProg.value = withTiming(
      introOpen ? 1 : 0,
      introOpen ? timing('common.msgFade') : timing('common.settle320'),
    );
  }, [drawerProg, introOpen, reducedMotion]);

  const drawerAnimStyle = useAnimatedStyle(() => ({
    opacity: drawerProg.value,
    transform: [{ translateY: (1 - drawerProg.value) * 320 }],
  }));

  const handleHoldClaimComplete = () => {
    if (!selectedRole || selectedTaken || isWon || app.claiming) return;
    setWonRoleId(selectedRole.roleId);
    setIntroOpen(false);
    const delayLit = reducedMotion ? 0 : 1150;
    claimTimerRef.current = setTimeout(() => {
      setLit(true);
      playSfx('done');
      // 在展示完翻面灌光仪式后调用真实认领（parity 模式停留在仪式末帧供对齐）
      if (!app.showDemoMode) {
        afterTimerRef.current = setTimeout(() => {
          void app.claim(selectedRole.roleId).then((err) => {
            if (err) {
              setWonRoleId(null);
              setLit(false);
              setClaimError(`「${selectedRole.displayName}」${err}`);
            } else if (Platform.OS !== 'web') {
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            }
          });
        }, reducedMotion ? 100 : 1600);
      }
    }, delayLit);
  };

  // 查找某角色被哪台平板认领
  const claimedLabelFor = (role: Role): string => {
    const devices = app.catalog.devices ?? [];
    const dev = devices.find((d) => d.roleName === role.displayName && role.roleId !== app.myRoleId);
    if (dev) {
      return dev.label.replace(/^[0-9]+号\s*·\s*/, '');
    }
    return '已被认领';
  };

  const isReleasedState = Boolean(app.releasedSeatNotice);
  // 五六个人排三行时缩一点，最后一行才不会被认领条切掉。
  const portraitCardW = roles.length > 4 ? 166 : 196;
  const cardWidth = isPortrait ? portraitCardW : isReleasedState ? 152 : 156;
  const cardHeight = isPortrait ? Math.round(portraitCardW * (232 / 156)) : isReleasedState ? 226 : 232;
  const wallGap = isPortrait ? 20 : isReleasedState ? 20 : 22;
  const cardRowTop = isPortrait ? 192 : isReleasedState ? 226 : 220;

  return (
    <View style={styles.root}>
      {/* 顶部胶囊：《剧本名》 + 换电脑 */}
      <View style={[styles.topRow, { top: topPad, left: sidePad, right: sidePad }]}>
        <GlassSurface borderRadius={999} style={styles.topPill}>
          <Text style={[styles.topPillText, { color: palette.ink2, fontFamily: FONT.sans }]}>
            《{app.catalog.storyTitle}》
          </Text>
        </GlassSurface>
        <Pressable
          testID="rolepick-change-pc-btn"
          accessibilityRole="button"
          accessibilityLabel="换电脑"
          hitSlop={6}
          onPress={() => {
            playSfx('tap');
            void app.disconnect();
          }}
        >
          <GlassSurface borderRadius={999} style={styles.topPill}>
            <Text style={[styles.topPillText, { color: palette.ink2, fontFamily: FONT.sans }]}>
              换电脑
            </Text>
          </GlassSurface>
        </Pressable>
      </View>

      {/* 大标题：今晚你坐哪一座 */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.header,
          { top: isPortrait ? 92 : 96 },
          Platform.OS === 'web' && introOpen
            ? ({ filter: 'blur(6px)', opacity: 0.45 } as unknown as Record<string, unknown>)
            : null,
          fadeOutStyle,
        ]}
      >
        <Text
          style={[
            styles.title,
            {
              color: palette.ink,
              fontFamily: FONT.disp,
              fontSize: isPortrait ? 38 : 42,
              letterSpacing: isPortrait ? 10.6 : 12.6,
            },
          ]}
        >
          今晚你坐哪一座
        </Text>
      </Animated.View>

      {/* 座位卡区：横屏单行居中（多于 6 或窄屏自动横向滚动）/ 竖屏 2 列网格 */}
      <ScrollView
        horizontal={!isPortrait}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        style={[
          isPortrait ? { marginTop: cardRowTop - 32, marginBottom: 150 } : styles.landScroll,
          isWon ? ({ overflow: 'visible' } as never) : null,
          Platform.OS === 'web' && introOpen
            ? ({ filter: 'blur(6px)', opacity: 0.45 } as unknown as Record<string, unknown>)
            : null,
        ]}
        contentContainerStyle={
          isPortrait
            ? [styles.portraitGrid, { rowGap: 20, columnGap: 32, paddingTop: 32, paddingHorizontal: 20, width: 2 * cardWidth + 32 + 40 }]
            : [
                styles.landRow,
                {
                  paddingHorizontal: Math.max(24, (winW - (Math.min(6, roles.length) * cardWidth + Math.max(0, Math.min(6, roles.length) - 1) * wallGap)) / 2),
                  paddingTop: cardRowTop,
                  gap: wallGap,
                },
              ]
        }
      >
        {roles.map((role, index) => {
          const taken = !app.ownsOrFree(role.roleId) && wonRoleId !== role.roleId;
          const isSelected = selectedRole?.roleId === role.roleId && (!taken || wonRoleId === role.roleId);
          const isWinner = wonRoleId === role.roleId;
          const measure = cardCenters[role.roleId];
          const dx = measure ? winW / 2 - measure.x : 0;
          const dy = isPortrait
            ? (measure ? winH / 2 - 40 - measure.y + (isSelected ? 12 : 0) : 0)
            : 40;

          return (
            <RoleSeatCard
              key={role.roleId}
              index={index}
              role={role}
              taken={taken}
              claimedBy={claimedLabelFor(role)}
              selected={isSelected && !app.releasedSeatNotice}
              flatRow={Boolean(app.releasedSeatNotice)}
              freeHighlight={Boolean(app.releasedSeatNotice && app.releasedRoleId === role.roleId)}
              won={isWon}
              isWinner={isWinner}
              lit={lit}
              dx={dx}
              dy={dy}
              cardWidth={cardWidth}
              cardHeight={cardHeight}
              isPortrait={isPortrait}
              reducedMotion={reducedMotion}
              onLayoutCenter={(cx, cy) => {
                setCardCenters((prev) => {
                  const e = prev[role.roleId];
                  if (e && Math.abs(e.x - cx) < 1 && Math.abs(e.y - cy) < 1) return prev;
                  return { ...prev, [role.roleId]: { x: cx, y: cy } };
                });
              }}
              onPress={() => {
                if (taken || isWon) return;
                playSfx('tap');
                if (Platform.OS !== 'web') void Haptics.selectionAsync();
                if (app.releasedSeatNotice) app.setReleasedNotice(null, null);
                setSelectedId(role.roleId);
              }}
            />
          );
        })}
      </ScrollView>

      {/* 底部磨砂确认浮条（刚退出座位时显示轻量退角提示条 .psheet） */}
      <Animated.View
        pointerEvents={isWon ? 'none' : 'box-none'}
        style={[
          styles.sheetWrap,
          {
            left: isPortrait ? 48 : 80,
            right: isPortrait ? 48 : 80,
            bottom: isPortrait ? 42 : 40,
          },
          fadeOutStyle,
        ]}
      >
        {app.releasedSeatNotice ? (
          <GlassSurface
            borderRadius={26}
            style={{
              height: 90,
              paddingLeft: 32,
              paddingRight: 24,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Text style={{ fontSize: 14, color: palette.ink2, fontFamily: FONT.sans }}>
              {app.releasedSeatNotice}
            </Text>
            <Pressable
              testID="role-release-pick-again"
              onPress={() => {
                playSfx('tap');
                app.setReleasedNotice(null, null);
              }}
              style={{
                height: 36,
                paddingHorizontal: 18,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: palette.line,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontSize: 13.5, color: palette.ink2, fontFamily: FONT.sans }}>
                选择座位
              </Text>
            </Pressable>
          </GlassSurface>
        ) : (
        <GlassSurface
          borderRadius={28}
          style={[
            styles.sheetCard,
            { height: isPortrait ? 108 : 96 },
          ]}
        >
          <View style={styles.sheetInner}>
            <View style={styles.sheetTextCol}>
              <View style={styles.sheetTitleRow}>
                <Text style={[styles.sheetName, { color: palette.ink, fontFamily: FONT.sans }]}>
                  {selectedRole?.displayName ?? '请选择角色'}
                </Text>
                {selectedRole ? (
                  <Pressable
                    testID="role-open-intro"
                    onPress={() => {
                      playSfx('tap');
                      setIntroImageFailed(false);
                      setIntroOpen(true);
                    }}
                    style={[
                      styles.introBadgeBtn,
                      {
                        backgroundColor: designAlpha(palette.brass, 0.14),
                      },
                    ]}
                  >
                    <Text style={[styles.introLink, { color: palette.brass, fontFamily: FONT.sans }]}>
                      人物介绍
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              <Text style={[styles.sheetDesc, { color: palette.ink2, fontFamily: FONT.sans }]} numberOfLines={1}>
                {selectedRole?.publicDescription ?? '选定座位后，即可打开你的专属角色本。'}
              </Text>
            </View>

            <HoldButton
              testID="role-hold-claim"
              label="按住认领"
              durationMs={dur('sF.holdClaim')}
              height={60}
              borderRadius={999}
              fillColor={designAlpha(APP_COLORS.white, 0.35)}
              disabled={!selectedRole || selectedTaken || app.claiming || isWon}
              onProgress={setHoldProg}
              onComplete={handleHoldClaimComplete}
              leading={<ClaimRingIcon progress={holdProg} color={palette.on} />}
              contentGap={10}
              shadow={false}
              style={{ paddingHorizontal: isPortrait ? 30 : 34 }}
              textStyle={{ fontSize: 16, fontWeight: '600' }}
            />
          </View>
        </GlassSurface>
        )}
      </Animated.View>

      {/* 认领完成后的缓存提示条 (.after) */}
      {isWon ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.afterWrap,
            { bottom: isPortrait ? 140 : 90 },
            afterStyle,
          ]}
        >
          <Text style={[styles.afterText, { color: palette.ink3, fontFamily: FONT.sans }]}>
            正在把角色本存到这台平板
          </Text>
          <View style={[styles.afterTrack, { backgroundColor: palette.inkFaint, width: isPortrait ? 200 : 180 }]}>
            <Animated.View style={[styles.afterFill, { backgroundColor: palette.brass }, afterBarStyle]} />
          </View>
        </Animated.View>
      ) : null}

      {/* 底升人物介绍抽屉 (t2s2) */}
      {introOpen && selectedRole ? (
        <View style={styles.introBackdrop} pointerEvents="box-none">
          <Pressable
            style={[StyleSheet.absoluteFill, { backgroundColor: palette.shade }]}
            onPress={() => setIntroOpen(false)}
          />
          <Animated.View
            style={[
              styles.introDrawerWrap,
              {
                left: isPortrait ? 24 : 80,
                right: isPortrait ? 24 : 80,
              },
              drawerAnimStyle,
            ]}
          >
            <GlassSurface
              borderRadius={28}
              tintColor={palette.panel}
              style={[styles.introDrawerCard, { backgroundColor: palette.panel }]}
            >
              <Pressable
                testID="role-intro-close"
                accessibilityLabel="关闭"
                onPress={() => {
                  playSfx('tap');
                  setIntroOpen(false);
                }}
                style={[
                  styles.drawerCloseBtn,
                  {
                    backgroundColor: palette.inkFaint,
                  },
                ]}
              >
                <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
                  <Path
                    d="M6 6l12 12M18 6L6 18"
                    stroke={palette.ink2}
                    strokeWidth={1.6}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </Svg>
              </Pressable>

              <View style={styles.introDrawerHeader}>
                {introImageSource && !introImageFailed ? (
                  <View
                    style={[
                      styles.introEmblem,
                      {
                        borderColor: designAlpha(palette.brass, 0.34),
                        backgroundColor: palette.deep,
                      },
                    ]}
                  >
                    <Image
                      source={introImageSource}
                      contentFit="cover"
                      transition={0}
                      cachePolicy="memory-disk"
                      recyclingKey={`role-intro-${selectedRole.roleId}`}
                      style={[StyleSheet.absoluteFill, { top: '-3%', bottom: '-3%', left: '-3%', right: '-3%' }]}
                      onError={() => setIntroImageFailed(true)}
                    />
                  </View>
                ) : (
                  <LinearGradient
                    colors={[designAlpha(palette.brass, 0.16), palette.deep]}
                    start={{ x: 0.1, y: 0 }}
                    end={{ x: 0.9, y: 1 }}
                    style={[
                      styles.introEmblem,
                      {
                        borderColor: designAlpha(palette.brass, 0.34),
                      },
                    ]}
                  >
                    <View
                      pointerEvents="none"
                      style={[
                        styles.emblemHalo,
                        {
                          backgroundColor: designAlpha(palette.brass, 0.26),
                        },
                      ]}
                    />
                    <Text style={[styles.introEmblemBig, { color: palette.brass, fontFamily: FONT.serif }]}>
                      {ORDINALS[selectedIndex] ?? `${selectedIndex + 1}`}
                    </Text>
                    <Text style={[styles.introEmblemSmall, { color: palette.ink3, fontFamily: FONT.sans }]}>
                      {selectedRole.displayName}
                    </Text>
                  </LinearGradient>
                )}

                <View style={styles.introInfo}>
                  <Text style={[styles.introTitle, { color: palette.ink, fontFamily: FONT.disp }]}>
                    {selectedRole.displayName}
                  </Text>
                  <View style={[styles.introRule, { backgroundColor: palette.brass }]} />
                  <ScrollView style={{ maxHeight: 196 }}>
                    <Text style={[styles.introBio, { color: palette.ink2, fontFamily: FONT.serif }]}>
                      {selectedRole.publicDescription ?? '角色档案尚未公开。'}
                    </Text>
                  </ScrollView>
                  <View style={styles.introFoot}>
                    <HoldButton
                      testID="role-intro-claim"
                      label="按住认领"
                      durationMs={dur('sF.holdClaim')}
                      height={60}
                      borderRadius={999}
                      fillColor={designAlpha(APP_COLORS.white, 0.35)}
                      disabled={selectedTaken || app.claiming || isWon}
                      onComplete={handleHoldClaimComplete}
                      leading={<ClaimRingIcon progress={0} color={palette.on} />}
                      contentGap={10}
                      shadow={false}
                      style={{ paddingHorizontal: 34 }}
                      textStyle={{ fontSize: 16, fontWeight: '600' }}
                    />
                  </View>
                </View>
              </View>
            </GlassSurface>
          </Animated.View>
        </View>
      ) : null}

      {claimError ? (
        <GlassSurface borderRadius={20} style={[styles.toast, { backgroundColor: palette.ink }]}>
          <Pressable onPress={() => setClaimError(null)}>
            <Text style={[styles.toastText, { color: palette.bg, fontFamily: FONT.sans }]}>{claimError}</Text>
          </Pressable>
        </GlassSurface>
      ) : null}
    </View>
  );
}

function ClaimRingIcon({ progress, color }: { progress: number; color: string }) {
  const dashOffset = CLAIM_RING_CIRC * (1 - Math.max(0, Math.min(1, progress)));
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" style={{ transform: [{ rotate: '-90deg' }] }}>
      <Circle cx={12} cy={12} r={9.5} stroke={color} strokeOpacity={0.28} strokeWidth={2.4} fill="none" />
      <Circle
        cx={12}
        cy={12}
        r={9.5}
        stroke={color}
        strokeWidth={2.4}
        strokeDasharray={`${CLAIM_RING_CIRC}`}
        strokeDashoffset={dashOffset}
        strokeLinecap="round"
        fill="none"
      />
    </Svg>
  );
}

function RoleSeatCard({
  index,
  role,
  taken,
  claimedBy,
  selected,
  flatRow = false,
  freeHighlight = false,
  won,
  isWinner,
  lit,
  dx,
  dy,
  cardWidth,
  cardHeight,
  isPortrait,
  reducedMotion,
  onLayoutCenter,
  onPress,
}: {
  index: number;
  role: Role;
  taken: boolean;
  claimedBy: string;
  selected: boolean;
  flatRow?: boolean;
  freeHighlight?: boolean;
  won: boolean;
  isWinner: boolean;
  lit: boolean;
  dx: number;
  dy: number;
  cardWidth: number;
  cardHeight: number;
  isPortrait: boolean;
  reducedMotion: boolean;
  onLayoutCenter: (cx: number, cy: number) => void;
  onPress: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const gradColors = (flatRow ? RELEASE_SEAT_PALETTES : POSTER_PALETTES)[index % POSTER_PALETTES.length]!;
  const ordinal = ORDINALS[index] ?? String(index + 1);
  const [failedPortraitUrl, setFailedPortraitUrl] = useState<string | null>(null);
  const [imageAspectRatio, setImageAspectRatio] = useState<number | null>(null);
  const imageUrl = role.publicImageUrl ?? null;
  const imgSrc =
    imageUrl && failedPortraitUrl !== imageUrl
      ? resolveImageSource(roleIntroImageSource(app, role.roleId, imageUrl))
      : null;
  const effectiveCardHeight =
    isPortrait && imgSrc && imageAspectRatio
      ? Math.round(cardWidth / imageAspectRatio)
      : cardHeight;

  const selScale = useSharedValue(selected ? 1.08 : flatRow ? 1 : 0.94);
  const selY = useSharedValue(selected ? -18 : 0);
  const cardOpacity = useSharedValue(taken ? 0.7 : 1);
  const winProg = useSharedValue(isWinner ? 1 : 0);
  const litProg = useSharedValue(lit && isWinner ? 1 : 0);

  useEffect(() => {
    if (won) {
      if (isWinner) {
        if (reducedMotion) {
          winProg.value = 1;
        } else {
          winProg.value = withTiming(1, APP_MOTION.windSnap);
        }
      } else {
        cardOpacity.value = reducedMotion ? 0 : withTiming(0, timing('common.settle450'));
        selScale.value = reducedMotion ? 0.8 : withTiming(0.8, timing('common.settle450'));
      }
      return;
    }

    winProg.value = 0;
    cardOpacity.value = reducedMotion ? (taken ? 0.7 : 1) : withTiming(taken ? 0.7 : 1, APP_MOTION.roleCardFade);
    const targetScale = selected ? (isPortrait ? 1.06 : 1.08) : flatRow ? 1 : isPortrait ? 0.95 : 0.94;
    const targetY = selected ? (isPortrait ? -12 : -18) : 0;
    if (reducedMotion) {
      selScale.value = targetScale;
      selY.value = targetY;
    } else {
      selScale.value = withTiming(targetScale, timing('common.cardRise'));
      selY.value = withTiming(targetY, timing('common.cardRise'));
    }
  }, [cardOpacity, flatRow, isPortrait, isWinner, reducedMotion, selScale, selY, selected, taken, winProg, won]);

  useEffect(() => {
    if (lit && isWinner) {
      if (reducedMotion) {
        litProg.value = 1;
      } else {
        litProg.value = safeWithDelay(del('common.fillRise'), withTiming(1, timing('common.fillRise')));
      }
    } else {
      litProg.value = 0;
    }
  }, [isWinner, lit, litProg, reducedMotion]);

  const winScale = isPortrait ? 1.48 : 1.55;
  const layoutW = Math.round(cardWidth * winScale);
  const layoutH = Math.round(effectiveCardHeight * winScale);

  const outerAnimStyle = useAnimatedStyle(() => {
    const baseScale = selScale.value / winScale;
    if (isWinner) {
      const tx = dx * winProg.value;
      const ty = selY.value * (1 - winProg.value) + dy * winProg.value;
      const sc = baseScale * (1 - winProg.value) + winProg.value;
      return {
        opacity: 1,
        zIndex: 6,
        transform: [{ translateX: tx }, { translateY: ty }, { scale: sc }],
      };
    }
    return {
      opacity: cardOpacity.value,
      zIndex: selected ? 2 : 1,
      transform: [{ translateY: selY.value }, { scale: baseScale }],
    };
  });

  const frontFaceStyle = useAnimatedStyle(() => {
    const rot = winProg.value * 180;
    return {
      opacity: rot < 90 ? 1 : 0,
      transform: [{ perspective: 1400 }, { rotateY: `${rot}deg` }],
    };
  });

  const backFaceStyle = useAnimatedStyle(() => {
    const rot = winProg.value * 180 + 180;
    return {
      opacity: rot >= 270 ? 1 : 0,
      transform: [{ perspective: 1400 }, { rotateY: `${rot}deg` }],
    };
  });

  const numeralLitStyle = useAnimatedStyle(() => ({
    height: `${Math.round(litProg.value * 100)}%`,
  }));

  const handleLayout = (e: LayoutChangeEvent) => {
    const target = (e.nativeEvent as unknown as { target?: { getBoundingClientRect?: () => DOMRect } }).target;
    if (Platform.OS === 'web' && target && typeof target.getBoundingClientRect === 'function') {
      const r = target.getBoundingClientRect();
      onLayoutCenter(r.left + r.width / 2, r.top + r.height / 2);
      return;
    }
    const { x, y, width, height } = e.nativeEvent.layout;
    onLayoutCenter(x + width / 2, y + height / 2);
  };

  const frontShadow: Record<string, unknown> =
    Platform.OS === 'web'
      ? selected
        ? {
            boxShadow: `0 40px 50px -24px ${designAlpha(APP_COLORS.black, 0.9)}, 0 0 0 2px ${palette.brass}, 0 0 40px -6px ${designAlpha(palette.brass, 0.6)}`,
          }
        : freeHighlight
          ? {
              boxShadow: `0 28px 46px -20px ${designAlpha(APP_COLORS.black, 0.85)}, 0 0 0 1.5px ${designAlpha(palette.brass, 0.65)}`,
            }
          : {
              boxShadow: isPortrait
                ? `0 24px 40px -22px ${designAlpha(APP_COLORS.black, 0.85)}`
                : `0 24px 40px -22px ${designAlpha(APP_COLORS.black, 0.85)}, inset 0 1px 0 ${designAlpha(APP_COLORS.white, 0.12)}`,
            }
      : {
          borderWidth: selected ? 2 : freeHighlight ? 1.5 : isPortrait ? 0 : 1,
          borderColor: selected || freeHighlight ? palette.brass : isPortrait ? 'transparent' : designAlpha(APP_COLORS.white, 0.12),
          shadowColor: selected || freeHighlight ? palette.brass : APP_COLORS.black,
          shadowOpacity: selected ? 0.55 : freeHighlight ? 0.35 : 0.45,
          shadowRadius: selected ? 22 : 16,
          shadowOffset: { width: 0, height: 14 },
        };

  const backShadow: Record<string, unknown> =
    Platform.OS === 'web'
      ? {
          boxShadow: `0 40px 50px -24px ${designAlpha(APP_COLORS.black, 0.9)}, 0 0 0 2px ${palette.brass}, 0 0 40px -6px ${designAlpha(palette.brass, 0.6)}`,
        }
      : {
          borderWidth: 1.5,
          borderColor: palette.brass,
          shadowColor: APP_COLORS.black,
          shadowOpacity: 0.6,
          shadowRadius: 24,
          shadowOffset: { width: 0, height: 18 },
        };

  return (
    <Pressable
      testID={`role-seat-${index}`}
      onPress={onPress}
      disabled={taken || won}
      onLayout={handleLayout}
      accessibilityLabel={role.displayName}
      style={{ width: cardWidth, height: effectiveCardHeight }}
    >
      <Animated.View
        style={[
          {
            position: 'absolute',
            left: (cardWidth - layoutW) / 2,
            top: (effectiveCardHeight - layoutH) / 2,
            width: layoutW,
            height: layoutH,
          },
          outerAnimStyle,
        ]}
      >
        {/* 卡牌正面 */}
        <Animated.View
          style={[
            styles.face,
            { borderRadius: Math.round(18 * winScale) },
            frontShadow,
            {
              filter: won === false && !selected && !flatRow && !isPortrait ? 'brightness(0.75) saturate(0.8)' : undefined,
            } as never,
            frontFaceStyle,
          ]}
        >
          {imgSrc ? (
            <Image
              source={imgSrc}
              contentFit="cover"
              allowDownscaling={false}
              transition={0}
              cachePolicy="memory-disk"
              recyclingKey={`role-card-${role.roleId}`}
              // 扫描件边上有一圈白纸，往外放 3% 裁掉。
              style={[StyleSheet.absoluteFill, { top: '-3%', bottom: '-3%', left: '-3%', right: '-3%' }]}
              onLoad={(e) => {
                const w = e?.source?.width;
                const h = e?.source?.height;
                if (typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0) {
                  const ratio = Math.max(0.45, Math.min(1.8, w / h));
                  setImageAspectRatio(ratio);
                }
              }}
              onError={() => imageUrl && setFailedPortraitUrl(imageUrl)}
            />
          ) : (
            <LinearGradient
              colors={gradColors}
              start={{ x: 0.33, y: 0 }}
              end={{ x: 0.67, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
          )}

          <View
            style={[
              styles.faceContent,
              taken && Platform.OS === 'web'
                ? ({ filter: 'blur(5px)', opacity: 0.5 } as unknown as Record<string, unknown>)
                : taken
                  ? { opacity: 0.42 }
                  : null,
            ]}
          >
            {!imgSrc ? (
              <Text
                style={[
                  styles.mono,
                  {
                    fontFamily: FONT.serif,
                    fontSize: Math.round((isPortrait ? 94 : 92) * winScale),
                    lineHeight: Math.round(100 * winScale),
                    top: Math.round((isPortrait ? 38 : 34) * winScale),
                  },
                ]}
              >
                {ordinal}
              </Text>
            ) : null}
            <Text
              style={[
                styles.nm,
                {
                  fontFamily: FONT.sans,
                  fontSize: Math.round(15 * winScale),
                  letterSpacing: 1.2 * winScale,
                  left: Math.round(10 * winScale),
                  right: Math.round(10 * winScale),
                  bottom: Math.round((isPortrait ? 20 : 18) * winScale),
                },
              ]}
            >
              {role.displayName}
            </Text>
          </View>

          {taken ? (
            <View style={[styles.lockOverlay, { gap: Math.round(6 * winScale) }]}>
              {Platform.OS === 'ios' ? (
                <BlurView intensity={16} tint="dark" style={StyleSheet.absoluteFill} />
              ) : null}
              <Svg width={Math.round(18 * winScale)} height={Math.round(18 * winScale)} viewBox="0 0 24 24" fill="none">
                <Rect x={5} y={11} width={14} height={9} rx={2.5} stroke={APP_COLORS.white} strokeWidth={1.6} />
                <Path d="M8 11V8a4 4 0 0 1 8 0v3" stroke={APP_COLORS.white} strokeWidth={1.6} strokeLinecap="round" />
              </Svg>
              <Text
                style={[
                  styles.lockOwner,
                  {
                    fontFamily: FONT.sans,
                    fontSize: Math.round(12 * winScale),
                    letterSpacing: 1.2 * winScale,
                  },
                ]}
              >
                {claimedBy}
              </Text>
            </View>
          ) : null}
        </Animated.View>

        {/* 卡牌背面（翻转后从下往上点亮大号细体序数） */}
        <Animated.View style={[styles.face, { borderRadius: Math.round(18 * winScale) }, backShadow, backFaceStyle]}>
          <LinearGradient
            colors={[palette.panel, palette.deep]}
            start={{ x: 0.41, y: 0 }}
            end={{ x: 0.59, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <View style={[styles.backInner, { gap: Math.round(4 * winScale) }]}>
            <Text
              style={[
                styles.backKicker,
                {
                  color: palette.ink3,
                  fontFamily: FONT.sans,
                  fontSize: Math.round(9 * winScale),
                  letterSpacing: 4.5 * winScale,
                },
              ]}
            >
              今晚你是
            </Text>
            <View style={[styles.mono2Wrap, { height: Math.round(92 * winScale) }]}>
              {/* 暗底序数 */}
              <Text
                style={[
                  styles.mono2,
                  {
                    fontFamily: FONT.serif,
                    fontSize: Math.round((isPortrait ? 84 : 80) * winScale),
                    lineHeight: Math.round(92 * winScale),
                    color: palette.isDark ? designAlpha(COLORS.night.ink, 0.16) : designAlpha(COLORS.night.text, 0.16),
                  },
                ]}
              >
                {ordinal}
              </Text>
              {/* 从下往上灌满的金色序数 */}
              <Animated.View style={[styles.mono2FillClip, numeralLitStyle]}>
                <Text
                  style={[
                    styles.mono2,
                    styles.mono2BottomAnchored,
                    {
                      fontFamily: FONT.serif,
                      fontSize: Math.round((isPortrait ? 84 : 80) * winScale),
                      lineHeight: Math.round(92 * winScale),
                      color: palette.brass,
                    },
                  ]}
                >
                  {ordinal}
                </Text>
              </Animated.View>
            </View>
            <Text
              style={[
                styles.nm2,
                {
                  color: palette.ink2,
                  fontFamily: FONT.sans,
                  fontSize: Math.round(11 * winScale),
                  letterSpacing: 2.2 * winScale,
                },
              ]}
            >
              {role.displayName}
            </Text>
          </View>
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    position: 'relative',
  },
  topRow: {
    position: 'absolute',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    zIndex: 10,
  },
  topPill: {
    height: 38,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  topPillText: {
    fontSize: 14,
  },
  header: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 4,
  },
  title: {
    fontWeight: '400',
    textAlign: 'center',
  },
  landScroll: {
    flex: 1,
  },
  landRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingBottom: 160,
  },
  portraitGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignSelf: 'center',
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 170,
  },
  face: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 18,
    overflow: 'hidden',
    backfaceVisibility: 'hidden',
  },
  faceContent: {
    flex: 1,
    position: 'relative',
  },
  mono: {
    position: 'absolute',
    left: 0,
    right: 0,
    textAlign: 'center',
    fontWeight: '300',
    lineHeight: 100,
    color: designAlpha(APP_COLORS.white, 0.88),
  },
  nm: {
    position: 'absolute',
    left: 10,
    right: 10,
    textAlign: 'center',
    fontSize: 15,
    letterSpacing: 1.2,
    color: designAlpha(APP_COLORS.white, 0.90),
  },
  lockOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  lockOwner: {
    color: APP_COLORS.white,
    fontSize: 12,
    letterSpacing: 1.2,
  },
  backInner: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  backKicker: {
    fontSize: 9,
    letterSpacing: 4.5,
  },
  mono2Wrap: {
    height: 92,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  mono2: {
    fontWeight: '300',
    lineHeight: 92,
    textAlign: 'center',
  },
  mono2FillClip: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  mono2BottomAnchored: {
    lineHeight: 92,
  },
  nm2: {
    fontSize: 11,
    letterSpacing: 2.2,
  },
  sheetWrap: {
    position: 'absolute',
    zIndex: 8,
  },
  sheetCard: {
    justifyContent: 'center',
    paddingLeft: 32,
    paddingRight: 16,
  },
  sheetInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
  },
  sheetTextCol: {
    flex: 1,
    minWidth: 0,
  },
  sheetTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
  },
  sheetName: {
    fontSize: 19,
    fontWeight: '600',
    lineHeight: 30.4,
  },
  introBadgeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginTop: 2,
    borderRadius: 999,
  },
  introLink: {
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 20.8,
  },
  sheetDesc: {
    fontSize: 14,
    lineHeight: 22.4,
    marginTop: 4,
  },
  afterWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 8,
  },
  afterText: {
    fontSize: 14,
    letterSpacing: 2.8,
  },
  afterTrack: {
    height: 2,
    borderRadius: 2,
    marginTop: 12,
    overflow: 'hidden',
  },
  afterFill: {
    height: '100%',
    borderRadius: 2,
  },
  introBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
    zIndex: 25,
  },
  introDrawerWrap: {
    position: 'absolute',
    bottom: 34,
  },
  introDrawerCard: {
    height: 408,
    paddingVertical: 34,
    paddingHorizontal: 40,
    justifyContent: 'center',
  },
  drawerCloseBtn: {
    position: 'absolute',
    right: 20,
    top: 20,
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 4,
  },
  introDrawerHeader: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 38,
  },
  introEmblem: {
    width: 248,
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    position: 'relative',
  },
  emblemHalo: {
    position: 'absolute',
    width: 200,
    height: 200,
    borderRadius: 100,
  },
  introEmblemBig: {
    fontSize: 138,
    fontWeight: '200',
    lineHeight: 145,
  },
  introEmblemSmall: {
    fontSize: 12,
    letterSpacing: 4.2,
  },
  introInfo: {
    flex: 1,
    minWidth: 0,
    paddingRight: 20,
  },
  introTitle: {
    marginTop: 4,
    fontSize: 32,
    letterSpacing: 3.8,
  },
  introRule: {
    height: 1,
    width: 48,
    marginTop: 16,
    marginBottom: 18,
    opacity: 0.7,
  },
  introBio: {
    fontSize: 17,
    lineHeight: 32,
  },
  introFoot: {
    marginTop: 12,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  toast: {
    position: 'absolute',
    top: 84,
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingVertical: 10,
    zIndex: 30,
  },
  toastText: {
    fontSize: 14,
    fontWeight: '500',
  },
});
