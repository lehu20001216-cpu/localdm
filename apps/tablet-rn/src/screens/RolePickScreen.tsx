import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useContext, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { AppIcon } from '../components/AppIcon';
import { GlassModal } from '../components/GlassModal';
import { GlassSurface } from '../components/GlassSurface';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { roleIntroImageSource } from '../data/pageImages';
import type { Role } from '../data/models';
import { useTheme } from '../theme/ThemeContext';
import { MOTION, SHAPE } from '../theme/tokens';

const POSTER_PALETTES: readonly [string, string][] = [
  ['#4B6573', '#233039'],
  ['#7E6C55', '#3A3024'],
  ['#9E514A', '#431D1A'],
  ['#725C7A', '#2F2438'],
  ['#5A7060', '#243228'],
  ['#7B6E52', '#342D20'],
];

/**
 * 海报墙选角（对照 v2/dir-1.png 第三屏）：
 * 选中海报居中放大、高光边框；已认领灰色不可点并带「已被认领」徽章；底部玻璃浮条显示介绍与确认入口。
 */
export function RolePickScreen() {
  const app = useAppState();
  const palette = useTheme();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const topPad = insets.top > 0 ? insets.top : 24;
  const roles = app.catalog.roles;

  const firstFree = useMemo(
    () => roles.find((r) => app.ownsOrFree(r.roleId))?.roleId ?? roles[0]?.roleId ?? null,
    [roles, app.catalog.claimedRoles, app.catalog.mine],
  );
  const [selectedId, setSelectedId] = useState<string | null>(firstFree);
  const [confirmRole, setConfirmRole] = useState<Role | null>(null);
  const [introRole, setIntroRole] = useState<Role | null>(null);
  const [introImageFailed, setIntroImageFailed] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

  const selectedRole =
    roles.find((r) => r.roleId === selectedId) ??
    roles.find((r) => r.roleId === firstFree) ??
    roles[0] ??
    null;
  const introImageSource = introRole?.publicImageUrl
    ? resolveImageSource(roleIntroImageSource(app, introRole.roleId, introRole.publicImageUrl))
    : null;

  const selectedTaken = selectedRole ? !app.ownsOrFree(selectedRole.roleId) : true;

  const handleConfirmJoin = async () => {
    if (!confirmRole || app.claiming) return;
    const roleToClaim = confirmRole;
    setConfirmRole(null);
    const err = await app.claim(roleToClaim.roleId);
    if (err) {
      if (Platform.OS !== 'web') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      }
      setClaimError(`「${roleToClaim.displayName}」${err}`);
    } else if (Platform.OS !== 'web') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  };

  return (
    <View style={[styles.root, { paddingTop: topPad + 16 }]}>
      {/* 顶部栏：剧本标题 + 换电脑 */}
      <View style={styles.topRow}>
        <GlassSurface borderRadius={18} style={styles.storyChip}>
          <Text style={[styles.storyText, { color: palette.brass }]}>
            《{app.catalog.storyTitle}》
          </Text>
        </GlassSurface>
        <Pressable onPress={() => void app.disconnect()}>
          <GlassSurface borderRadius={18} style={styles.swapChip}>
            <Text style={[styles.swapText, { color: palette.ink2 }]}>换电脑</Text>
          </GlassSurface>
        </Pressable>
      </View>

      {/* 居中标题 */}
      <View style={styles.header}>
        <Text style={[styles.title, { color: palette.ink }]}>今晚你坐哪一座</Text>
        <Text style={[styles.subtitle, { color: palette.ink3 }]}>
          选好后，这台平板只装这个角色的本子
        </Text>
      </View>

      {/* 海报墙 */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.wallScroll}
      >
        {roles.map((role, index) => {
          const taken = !app.ownsOrFree(role.roleId);
          const isSelected = selectedRole?.roleId === role.roleId && !taken;
          return (
            <PosterCard
              key={role.roleId}
              role={role}
              index={index}
              taken={taken}
              selected={isSelected}
              onPress={() => {
                if (taken) return;
                if (Platform.OS !== 'web') void Haptics.selectionAsync();
                setSelectedId(role.roleId);
              }}
            />
          );
        })}
      </ScrollView>

      {/* 底部玻璃确认栏 */}
      <View style={styles.bottomWrap}>
        <GlassSurface borderRadius={24} style={styles.bottomBar}>
          <View style={styles.bottomInner}>
            <View style={styles.bottomTextCol}>
              <View style={styles.bottomTitleRow}>
                <Text style={[styles.bottomName, { color: palette.ink }]}>
                  {selectedRole?.displayName ?? '请选择角色'}
                </Text>
                {selectedRole?.publicDescription || selectedRole?.publicImageUrl ? (
                  <Pressable onPress={() => {
                    setIntroImageFailed(false);
                    setIntroRole(selectedRole);
                  }}>
                    <Text style={[styles.introLink, { color: palette.brass }]}>人物介绍 ›</Text>
                  </Pressable>
                ) : null}
              </View>
              <Text style={[styles.bottomDesc, { color: palette.ink2 }]} numberOfLines={2}>
                {selectedRole?.publicDescription ?? '选定座位后，即可打开你的专属角色本。'}
              </Text>
            </View>

            <Pressable
              disabled={!selectedRole || selectedTaken || app.claiming}
              onPress={() => {
                if (!selectedRole || selectedTaken) return;
                if (Platform.OS !== 'web') {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                }
                setConfirmRole(selectedRole);
              }}
              style={({ pressed }) => [
                styles.chooseBtn,
                {
                  backgroundColor: selectedTaken ? palette.high : palette.brass,
                  opacity: pressed ? 0.85 : selectedTaken ? 0.5 : 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.chooseText,
                  { color: selectedTaken ? palette.ink3 : palette.on },
                ]}
              >
                {app.claiming ? '正在进入…' : '就选这一座'}
              </Text>
            </Pressable>
          </View>
        </GlassSurface>
      </View>

      {claimError ? (
        <GlassSurface borderRadius={20} style={[styles.toast, { backgroundColor: palette.ink }]}>
          <Pressable onPress={() => setClaimError(null)}>
            <Text style={[styles.toastText, { color: palette.bg }]}>{claimError}</Text>
          </Pressable>
        </GlassSurface>
      ) : null}

      {/* 认领确认弹窗 */}
      <GlassModal
        visible={confirmRole != null}
        variant="dialog"
        onClose={() => setConfirmRole(null)}
      >
        <Text style={[styles.dlgTitle, { color: palette.ink }]}>
          以「{confirmRole?.displayName ?? ''}」加入？
        </Text>
        <Text style={[styles.dlgBody, { color: palette.ink2 }]}>
          选错了可以在左上角头像里退出重选，或请主持人在电脑上释放。
        </Text>
        <View style={styles.dlgButtons}>
          <Pressable
            onPress={() => setConfirmRole(null)}
            style={[styles.dlgBtn, { borderColor: palette.line, borderWidth: 1 }]}
          >
            <Text style={[styles.dlgBtnText, { color: palette.ink2 }]}>再看看</Text>
          </Pressable>
          <Pressable
            onPress={() => void handleConfirmJoin()}
            style={[styles.dlgBtn, { backgroundColor: palette.brass }]}
          >
            <Text style={[styles.dlgBtnText, { color: palette.on, fontWeight: '600' }]}>就是我</Text>
          </Pressable>
        </View>
      </GlassModal>

      {/* 人物介绍弹窗 */}
      <GlassModal
        visible={introRole != null}
        variant="dialog"
        onClose={() => setIntroRole(null)}
      >
        <Text style={[styles.dlgTitle, { color: palette.ink }]}>
          {introRole?.displayName} · 人物介绍
        </Text>
        <ScrollView style={{ maxHeight: 280 }}>
          {introImageSource && !introImageFailed ? (
            <Image
              source={introImageSource}
              contentFit="contain"
              style={{ width: '100%', height: 200, borderRadius: 12, marginBottom: 12 }}
              onError={() => setIntroImageFailed(true)}
            />
          ) : introRole ? (
            <Text style={[styles.introImageFallback, { color: palette.ink3 }]}>暂无人物图</Text>
          ) : null}
          <Text style={[styles.dlgBody, { color: palette.ink2, textAlign: 'left', marginBottom: 12 }]}>
            {introRole?.publicDescription ?? '暂无公开人物介绍。'}
          </Text>
        </ScrollView>
        <Pressable
          onPress={() => setIntroRole(null)}
          style={[styles.dlgBtn, { backgroundColor: palette.brass, alignSelf: 'stretch' }]}
        >
          <Text style={[styles.dlgBtnText, { color: palette.on, fontWeight: '600' }]}>关闭</Text>
        </Pressable>
      </GlassModal>
    </View>
  );
}

function PosterCard({
  role,
  index,
  taken,
  selected,
  onPress,
}: {
  role: Role;
  index: number;
  taken: boolean;
  selected: boolean;
  onPress: () => void;
}) {
  const app = useAppState();
  const palette = useTheme();
  const gradColors = POSTER_PALETTES[index % POSTER_PALETTES.length]!;
  const [failedPortraitUrl, setFailedPortraitUrl] = useState<string | null>(null);

  const animStyle = useAnimatedStyle(() => ({
    transform: [
      {
        scale: withSpring(selected ? 1.12 : 1, MOTION.bounceSpring),
      },
      {
        translateY: withSpring(selected ? -10 : 0, MOTION.bounceSpring),
      },
    ],
    opacity: withSpring(taken ? 0.45 : selected ? 1 : 0.85, MOTION.springConfig),
  }));

  const imageUrl = role.publicImageUrl ?? null;
  const imgSrc = imageUrl && failedPortraitUrl !== imageUrl
    ? resolveImageSource(roleIntroImageSource(app, role.roleId, imageUrl))
    : null;

  return (
    <Pressable onPress={onPress} disabled={taken} style={styles.posterHit}
      accessibilityLabel={imgSrc ? role.displayName : `${role.displayName}，暂无人物图`}>
      <Animated.View style={[styles.posterWrap, animStyle]}>
        <View
          style={[
            styles.posterFrame,
            {
              borderColor: selected ? palette.brass : palette.glassBorder,
              borderWidth: selected ? 2.5 : 1,
              shadowColor: selected ? palette.brass : '#000',
              shadowOpacity: selected ? 0.35 : 0.32,
              shadowRadius: selected ? 22 : 16,
              shadowOffset: { width: 0, height: 12 },
            },
          ]}
        >
          {imgSrc ? (
            <Image source={imgSrc} contentFit="cover" style={StyleSheet.absoluteFill}
              onError={() => imageUrl && setFailedPortraitUrl(imageUrl)} />
          ) : (
            <LinearGradient
              colors={gradColors}
              start={{ x: 0.2, y: 0 }}
              end={{ x: 0.8, y: 1 }}
              style={StyleSheet.absoluteFill}
            >
              <View style={styles.missingPortrait}>
                <Text style={styles.missingPortraitHint}>暂无人物图</Text>
                <Text style={styles.missingPortraitName}>{role.displayName}</Text>
              </View>
            </LinearGradient>
          )}

          {taken ? (
            <View style={styles.takenBadge}>
              <AppIcon name="seal" size={11} color="#F6EBDD" />
              <Text style={styles.takenBadgeText}>已被认领</Text>
            </View>
          ) : null}
        </View>

        <Text
          style={[
            styles.posterName,
            { color: selected ? palette.ink : palette.ink2, fontWeight: selected ? '600' : '400' },
          ]}
          numberOfLines={1}
        >
          {role.displayName}
        </Text>
        <Text
          style={[
            styles.posterStatus,
            { color: taken ? palette.ink3 : selected ? palette.brass : palette.ink3 },
          ]}
        >
          {taken ? '已被选' : '可以选'}
        </Text>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingBottom: 24,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  storyChip: {
    height: 36,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  storyText: {
    fontSize: 13,
    fontWeight: '600',
  },
  swapChip: {
    height: 36,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  swapText: {
    fontSize: 13,
  },
  header: {
    alignItems: 'center',
    marginTop: 14,
    marginBottom: 8,
  },
  title: {
    fontSize: 34,
    letterSpacing: 4,
    fontWeight: '400',
  },
  subtitle: {
    fontSize: 13,
    marginTop: 6,
  },
  wallScroll: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 64,
    gap: 28,
  },
  posterHit: {
    paddingVertical: 22,
  },
  posterWrap: {
    width: 152,
    alignItems: 'flex-start',
  },
  posterFrame: {
    width: 152,
    height: 230,
    borderRadius: 12,
    overflow: 'hidden',
    position: 'relative',
  },
  missingPortrait: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
    gap: 12,
  },
  missingPortraitHint: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 12,
  },
  missingPortraitName: {
    color: '#FFF6EC',
    fontSize: 22,
    fontWeight: '600',
    textAlign: 'center',
  },
  introImageFallback: {
    height: 72,
    textAlign: 'center',
    textAlignVertical: 'center',
    marginBottom: 12,
  },
  takenBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.68)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  takenBadgeText: {
    color: '#F6EBDD',
    fontSize: 11,
  },
  posterName: {
    fontSize: 15,
    marginTop: 10,
  },
  posterStatus: {
    fontSize: 12,
    marginTop: 2,
  },
  bottomWrap: {
    paddingHorizontal: 40,
    alignItems: 'center',
  },
  bottomBar: {
    width: '100%',
    maxWidth: 1020,
    paddingVertical: 14,
    paddingHorizontal: 22,
  },
  bottomInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
  },
  bottomTextCol: {
    flex: 1,
  },
  bottomTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  bottomName: {
    fontSize: 16,
    fontWeight: '600',
  },
  introLink: {
    fontSize: 13,
    fontWeight: '500',
  },
  bottomDesc: {
    fontSize: 13,
    marginTop: 4,
    lineHeight: 19,
  },
  chooseBtn: {
    height: 44,
    paddingHorizontal: 24,
    borderRadius: SHAPE.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chooseText: {
    fontSize: 15,
    fontWeight: '600',
  },
  toast: {
    position: 'absolute',
    top: 72,
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  toastText: {
    fontSize: 14,
    fontWeight: '500',
  },
  dlgTitle: {
    fontSize: 22,
    fontWeight: '500',
    textAlign: 'center',
    marginBottom: 10,
  },
  dlgBody: {
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 22,
  },
  dlgButtons: {
    flexDirection: 'row',
    gap: 12,
  },
  dlgBtn: {
    flex: 1,
    height: 44,
    borderRadius: SHAPE.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dlgBtnText: {
    fontSize: 15,
  },
});
