import * as Haptics from 'expo-haptics';
import { hitArea } from '../theme/touch';
import React, { useEffect, useState } from 'react';
import { Image as RNImage, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import type { TabletApi } from '../data/api';
import type { ResolvedAvatar } from '../data/chatAvatar';
import { findMbtiAvatar } from '../data/mbtiAvatars';
import { avatarImageSource, seatImageSource } from '../data/pageImages';
import { COLORS, alpha } from '../theme/design';
import { timing } from '../theme/designEasing';
import { useAppReducedMotion } from '../theme/motion';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';

function resolveImageComponent(): React.ComponentType<any> | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-image') as { Image?: React.ComponentType<any> };
    if (mod?.Image && (typeof mod.Image === 'function' || typeof mod.Image === 'object')) {
      return mod.Image;
    }
  } catch {
    // Jest tests that do not mock expo-image fall back to react-native Image.
  }
  if (RNImage && (typeof RNImage === 'function' || typeof RNImage === 'object')) {
    return RNImage;
  }
  return null;
}

const AvatarImage = resolveImageComponent();

// eslint-disable-next-line @typescript-eslint/no-require-imports
const CODEX_MARK = require('../../assets/avatars/codex-mark-256.png');

export interface ChatAvatarProps {
  avatar: ResolvedAvatar;
  size: 28 | 36 | 48 | 64;
  api?: TabletApi | null;
  selected?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
  onMentionAction?: () => void;
  accessibilityLabel?: string;
  testID?: string;
}

export function ChatAvatar({
  avatar,
  size,
  api,
  selected = false,
  onPress,
  onLongPress,
  onMentionAction,
  accessibilityLabel,
  testID,
}: ChatAvatarProps) {
  const palette = useTheme();
  const reducedMotion = useAppReducedMotion();
  const [imgError, setImgError] = useState(false);
  const scale = useSharedValue(1);
  const bounceStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const mbtiEntry = avatar.kind === 'mbti' ? findMbtiAvatar(avatar.id) : undefined;
  const sourceKey =
    avatar.kind === 'seatImage'
      ? `seat:${avatar.key}`
      : avatar.kind === 'remotePhoto'
        ? `remote:${avatar.sha256}`
        : avatar.kind === 'localPhoto'
          ? `local:${avatar.uri}`
          : avatar.kind === 'mbti'
            ? `mbti:${avatar.id}`
            : avatar.kind;

  useEffect(() => {
    setImgError(false);
  }, [sourceKey]);

  let imageSource: number | { uri: string; headers?: Record<string, string> } | undefined;
  if (!imgError) {
    if (avatar.kind === 'mbti' && mbtiEntry) {
      imageSource = mbtiEntry.source;
    } else if (avatar.kind === 'seatImage') {
      imageSource = seatImageSource(api, avatar.key);
    } else if (avatar.kind === 'remotePhoto') {
      imageSource = avatarImageSource(api, avatar.sha256);
    } else if (avatar.kind === 'localPhoto') {
      imageSource = { uri: avatar.uri };
    }
  }

  const fallbackLabel =
    avatar.kind === 'nameplate'
      ? avatar.label
      : avatar.kind === 'codex'
        ? ''
        : avatar.kind === 'mbti'
          ? (mbtiEntry?.label ?? avatar.id)
          : avatar.fallbackLabel;

  const isCodex = avatar.kind === 'codex';
  const charCount = Math.max(
    2,
    fallbackLabel.length > 4 ? Math.ceil(fallbackLabel.length / 2) : fallbackLabel.length,
  );
  const nameplateFontSize = Math.max(9, Math.round((size * 0.72) / charCount));

  const isInteractive = Boolean(onPress || onLongPress || onMentionAction);
  const avatarAlt = isInteractive
    ? ''
    : (accessibilityLabel ?? (isCodex ? '主持人头像' : fallbackLabel ? `${fallbackLabel}的头像` : '头像'));

  const circle = (
    <View
      style={[
        styles.circle,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: isCodex ? COLORS.night.deep : palette.deep,
          borderWidth: selected ? 2 : 1,
          borderColor: selected ? palette.brass : isCodex ? alpha(COLORS.night.ink, 0.2) : palette.line,
        },
      ]}
    >
      {isCodex ? (
        AvatarImage ? (
          <AvatarImage
            source={CODEX_MARK}
            alt={avatarAlt}
            accessibilityLabel={avatarAlt}
            accessible={!isInteractive}
            accessibilityElementsHidden={isInteractive}
            importantForAccessibility={isInteractive ? 'no' : 'auto'}
            contentFit="contain"
            resizeMode="contain"
            transition={0}
            style={{
              width: Math.round(size * 0.68),
              height: Math.round(size * 0.68),
            }}
          />
        ) : null
      ) : imageSource && AvatarImage ? (
        <AvatarImage
          source={imageSource}
          alt={avatarAlt}
          accessibilityLabel={avatarAlt}
          accessible={!isInteractive}
          accessibilityElementsHidden={isInteractive}
          importantForAccessibility={isInteractive ? 'no' : 'auto'}
          contentFit="cover"
          resizeMode="cover"
          transition={0}
          cachePolicy="memory-disk"
          recyclingKey={sourceKey}
          onError={() => setImgError(true)}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <View
          style={[
            StyleSheet.absoluteFill,
            styles.center,
            { backgroundColor: alpha(palette.brass, 0.17) },
          ]}
        >
          <Text
            adjustsFontSizeToFit
            numberOfLines={2}
            style={{
              fontFamily: FONT.disp,
              textAlign: 'center',
              maxWidth: '82%',
              fontSize: nameplateFontSize,
              color: palette.brass,
            }}
          >
            {fallbackLabel}
          </Text>
        </View>
      )}
    </View>
  );

  if (!onPress && !onLongPress && !onMentionAction) {
    return (
      <View testID={testID} style={styles.staticWrap}>
        {circle}
      </View>
    );
  }

  const handleLongPress = onLongPress
    ? () => {
        if (Platform.OS !== 'web') {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
        }
        if (!reducedMotion) {
          const halfTiming = timing('common.settle200');
          scale.value = withSequence(
            withTiming(0.92, { ...halfTiming, duration: Math.max(1, Math.round(halfTiming.duration / 2)) }),
            withTiming(1, { ...halfTiming, duration: Math.max(1, Math.round(halfTiming.duration / 2)) }),
          );
        }
        onLongPress();
      }
    : undefined;

  const pad = hitArea(size);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? (onPress ? '更换头像' : '提及角色')}
      accessibilityActions={onMentionAction ? [{ name: 'mention', label: '提及' }] : undefined}
      onAccessibilityAction={
        onMentionAction
          ? (e) => {
              if (e.nativeEvent.actionName === 'mention') {
                onMentionAction();
              }
            }
          : undefined
      }
      onPress={onPress}
      onLongPress={handleLongPress}
      delayLongPress={onLongPress ? 350 : undefined}
      hitSlop={pad > 0 ? { top: pad, bottom: pad, left: pad, right: pad } : undefined}
      style={({ pressed }) => [styles.pressable, pressed && onPress ? styles.pressed : null]}
    >
      <Animated.View style={onLongPress ? bounceStyle : undefined}>
        {circle}
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  staticWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressable: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.78,
  },
  circle: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
