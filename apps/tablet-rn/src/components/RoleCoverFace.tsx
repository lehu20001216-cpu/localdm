import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ExpoImageSource } from '../data/fakeAssets';
import { APP_COLORS } from '../theme/appColors';
import { SPACE, alpha as designAlpha } from '../theme/design';
import { FONT, type Palette } from '../theme/tokens';
import type { AppState } from '../data/appState';
import { isNativePencilKitAvailable } from '../data/nativeBridge';
import { NativePencilCanvas } from './NativePencilCanvas';
import { NightFilterImage } from './NightFilterImage';

export function RoleCoverFace({
  source,
  reader,
  roleName,
  storyTitle,
  online,
  compact = false,
  hint = 'normal',
  scale = 1,
  palette,
}: {
  source: ExpoImageSource | null;
  /** 仅本席读本（不含选角等公开界面）可只读复显原件首页的旧批注。 */
  reader?: AppState;
  roleName?: string;
  storyTitle?: string;
  online: boolean;
  compact?: boolean;
  hint?: 'normal' | 'raised' | 'suppressed';
  scale?: number;
  palette: Palette;
}) {
  const [imgError, setImgError] = useState(false);
  useEffect(() => {
    setImgError(false);
  }, [source]);

  const showImage = Boolean(source) && !imgError;
  const legacyInk = reader?.book?.coverPageOffset === 1 && reader.openedPages > 0 &&
    !reader.readerAuthorizationPending && reader.myRoleId && source && typeof source !== 'number' &&
    (isNativePencilKitAvailable() || reader.readerNotes.strokesFor(1).length > 0);

  if (compact) {
    return (
      <View style={[StyleSheet.absoluteFill, styles.compactRoot, { backgroundColor: palette.deep }]}>
        <LinearGradient
          colors={[palette.panel, palette.deep]}
          start={{ x: 0.2, y: 0 }}
          end={{ x: 0.8, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        {showImage ? (
          <NightFilterImage
            source={source}
            nightMode="off"
            contentFit="cover"
            onError={() => setImgError(true)}
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <View style={styles.compactFallback}>
            {roleName ? (
              <Text
                numberOfLines={2}
                style={[styles.compactRole, { color: palette.ink, fontFamily: FONT.serif }]}
              >
                {roleName}
              </Text>
            ) : null}
          </View>
        )}
        <View
          pointerEvents="none"
          style={[
            styles.compactBadge,
            { backgroundColor: designAlpha(APP_COLORS.nightDeep, 0.78) },
          ]}
        >
          <Text style={[styles.compactBadgeText, { color: APP_COLORS.tintFFF6E2 }]}>封面</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={[StyleSheet.absoluteFill, styles.root, { backgroundColor: palette.deep }]} testID="role-cover-face">
      <LinearGradient
        colors={[palette.panel, palette.deep]}
        start={{ x: 0.25, y: 0 }}
        end={{ x: 0.75, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      {showImage ? (
        <NightFilterImage
          source={source}
          nightMode="off"
          contentFit="contain"
          onError={() => setImgError(true)}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <View style={styles.fallbackBody}>
          {storyTitle ? (
            <Text
              numberOfLines={1}
              style={[
                styles.storyTitle,
                { color: palette.ink3, fontSize: Math.max(11, Math.round(13 * scale)), fontFamily: FONT.sans },
              ]}
            >
              {storyTitle}
            </Text>
          ) : null}
          <Text
            numberOfLines={2}
            style={[
              styles.roleTitle,
              { color: palette.ink, fontSize: Math.max(22, Math.round(30 * scale)), fontFamily: FONT.serif },
            ]}
          >
            {roleName || '角色封面'}
          </Text>
          {!online || imgError ? (
            <Text
              style={[
                styles.offlineNote,
                { color: palette.ink3, fontSize: Math.max(11, Math.round(12 * scale)), fontFamily: FONT.sans },
              ]}
            >
              {!online ? '离线暂未缓存封面图' : '封面图加载失败'}
            </Text>
          ) : null}
        </View>
      )}
      {showImage && legacyInk && reader && source && typeof source !== 'number' ? (
        <NativePencilCanvas
          sessionKey={reader.pencilSessionKey} roleId={reader.pencilRoleKey} pageKey="role_1"
          imageUrl={source.uri} deviceHeader={reader.api?.device} secretHeader={reader.api?.secret}
          nightMode="off" contentFit="contain" interactive={false} zoomEnabled={false}
          fallbackStrokes={reader.readerNotes.strokesFor(1)}
        />
      ) : null}
      {hint !== 'suppressed' && <View
        pointerEvents="none"
        style={[
          styles.hintPill,
          {
            bottom: hint === 'raised' ? '14%' : Math.max(16, Math.round(22 * scale)),
            backgroundColor: designAlpha(APP_COLORS.nightDeep, 0.82),
            borderColor: designAlpha(palette.brass, 0.42),
          },
        ]}
      >
        <Text
          style={[
            styles.hintText,
            {
              color: APP_COLORS.tintFFF6E2,
              fontSize: Math.max(11, Math.round(13 * scale)),
              fontFamily: FONT.sans,
            },
          ]}
        >
          轻触或左滑翻到第 1 页
        </Text>
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  fallbackBody: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: SPACE[2],
  },
  storyTitle: {
    letterSpacing: 3,
    textAlign: 'center',
  },
  roleTitle: {
    fontWeight: '400',
    letterSpacing: 2,
    textAlign: 'center',
  },
  offlineNote: {
    marginTop: SPACE[2],
    letterSpacing: 1,
    textAlign: 'center',
  },
  hintPill: {
    position: 'absolute',
    alignSelf: 'center',
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[2],
    borderRadius: 999,
    borderWidth: 1,
  },
  hintText: {
    letterSpacing: 1.4,
    fontWeight: '500',
  },
  compactRoot: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  compactFallback: {
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactRole: {
    fontSize: 13,
    fontWeight: '500',
    textAlign: 'center',
  },
  compactBadge: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    borderRadius: 8,
    paddingHorizontal: SPACE[2],
    paddingVertical: 2,
  },
  compactBadgeText: {
    fontSize: 10,
    fontWeight: '600',
  },
});
