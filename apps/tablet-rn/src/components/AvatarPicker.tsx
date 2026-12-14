import { ActionPressable } from './ActionPressable';
import { hitArea } from '../theme/touch';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { TabletApi } from '../data/api';
import {
  type AvatarChoice,
  type AvatarTarget,
  avatarChoiceEquals,
  listBuiltinAvatarOptions,
} from '../data/chatAvatar';
import { MBTI_AVATARS } from '../data/mbtiAvatars';
import type { Role } from '../data/models';
import { SPACE, alpha } from '../theme/design';
import { useTheme } from '../theme/ThemeContext';
import { FONT, SHAPE } from '../theme/tokens';
import { ChatAvatar } from './ChatAvatar';
import { GlassModal } from './GlassModal';

export interface AvatarPickerProps {
  visible: boolean;
  target: AvatarTarget | null;
  currentChoice: AvatarChoice;
  roles: readonly Role[];
  sessionId: string | null;
  generation: number;
  myRoleId: string | null;
  api?: TabletApi | null;
  busy?: boolean;
  error?: string | null;
  onSelectBuiltin: (choice: AvatarChoice) => Promise<boolean>;
  onPickPhoto: () => Promise<boolean>;
  onResetDefault: () => Promise<boolean>;
  onClose: () => void;
}

export function AvatarPicker({
  visible,
  target,
  currentChoice,
  roles,
  sessionId,
  generation,
  myRoleId,
  api,
  busy = false,
  error = null,
  onSelectBuiltin,
  onPickPhoto,
  onResetDefault,
  onClose,
}: AvatarPickerProps) {
  const palette = useTheme();
  const resolvedTarget: AvatarTarget = target ?? 'me';
  const scrollRef = useRef<{ scrollTo: (opts: { y: number; animated?: boolean }) => void } | null>(null);
  const [scrollWidth, setScrollWidth] = useState(520);
  const mbtiSectionYRef = useRef<number | null>(null);
  const selectedMbtiYRef = useRef<number | null>(null);
  const didAutoScrollRef = useRef(false);

  const options = listBuiltinAvatarOptions({
    target: resolvedTarget,
    sessionId,
    generation,
    myRoleId,
    roles,
  });

  const mbtiColumns = scrollWidth < 440 ? 4 : 8;
  const mbtiItemWidth = Math.floor(scrollWidth / mbtiColumns);

  useEffect(() => {
    if (!visible || target === null) {
      didAutoScrollRef.current = false;
      selectedMbtiYRef.current = null;
      return;
    }
    if (currentChoice.kind === 'mbti' && !didAutoScrollRef.current && mbtiSectionYRef.current !== null && selectedMbtiYRef.current !== null) {
      didAutoScrollRef.current = true;
      const targetY = Math.max(0, mbtiSectionYRef.current + selectedMbtiYRef.current - 120);
      scrollRef.current?.scrollTo({ y: targetY, animated: false });
    }
  }, [visible, target, currentChoice]);

  const handleClose = () => {
    if (busy) return;
    onClose();
  };

  const handleBuiltin = async (choice: AvatarChoice) => {
    if (busy) return;
    const ok = await onSelectBuiltin(choice);
    if (ok) onClose();
  };

  const handlePickPhoto = async () => {
    if (busy) return;
    const ok = await onPickPhoto();
    if (ok) onClose();
  };

  const handleReset = async () => {
    if (busy) return;
    const ok = await onResetDefault();
    if (ok) onClose();
  };

  return (
    <GlassModal
      visible={visible && target !== null}
      onClose={handleClose}
      variant="dialog"
      dialogMaxWidth={600}
    >
      <View style={styles.root} testID="avatar-picker-modal">
        <View style={styles.header}>
          <Text style={[styles.title, { color: palette.ink, fontFamily: FONT.serif }]}>
            {resolvedTarget === 'host' ? '主持人头像' : '我的头像'}
          </Text>
          {busy ? <ActivityIndicator size="small" color={palette.brass} /> : null}
        </View>

        <ScrollView
          ref={scrollRef as never}
          style={styles.optionsScroll}
          contentContainerStyle={styles.sectionsContainer}
          showsVerticalScrollIndicator={false}
          onLayout={(e) => {
            const w = e.nativeEvent.layout.width;
            if (w > 0 && Math.abs(w - scrollWidth) > 2) {
              setScrollWidth(w);
            }
          }}
        >
          <View style={styles.grid}>
            {options.map((item) => {
              const isSelected = avatarChoiceEquals(currentChoice, item.choice);
              return (
                <ActionPressable
                  key={item.id}
                  testID={`avatar-option-${item.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  accessibilityState={{ selected: isSelected, disabled: busy, busy }}
                  disabled={busy}
                  onPress={() => void handleBuiltin(item.choice)}
                  style={({ pressed }) => [
                    styles.optionItem,
                    busy ? styles.disabledItem : pressed ? styles.pressedItem : null,
                  ]}
                >
                  <ChatAvatar
                    avatar={item.avatar}
                    size={64}
                    api={api}
                    selected={isSelected}
                  />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.optionLabel,
                      {
                        color: isSelected ? palette.brass : palette.ink2,
                        fontFamily: FONT.sans,
                      },
                    ]}
                  >
                    {item.label}
                  </Text>
                </ActionPressable>
              );
            })}
          </View>

          <View style={[styles.divider, { backgroundColor: palette.line }]} />

          <View
            style={styles.mbtiGrid}
            onLayout={(e) => {
              mbtiSectionYRef.current = e.nativeEvent.layout.y;
              if (
                visible &&
                target !== null &&
                currentChoice.kind === 'mbti' &&
                !didAutoScrollRef.current &&
                selectedMbtiYRef.current !== null
              ) {
                didAutoScrollRef.current = true;
                const targetY = Math.max(0, e.nativeEvent.layout.y + selectedMbtiYRef.current - 120);
                scrollRef.current?.scrollTo({ y: targetY, animated: false });
              }
            }}
          >
            {MBTI_AVATARS.map((mbti) => {
              const choice: AvatarChoice = { kind: 'mbti', id: mbti.id };
              const isSelected = avatarChoiceEquals(currentChoice, choice);
              return (
                <ActionPressable
                  key={mbti.id}
                  testID={`avatar-option-mbti-${mbti.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={mbti.label}
                  accessibilityState={{ selected: isSelected, disabled: busy, busy }}
                  disabled={busy}
                  onPress={() => void handleBuiltin(choice)}
                  onLayout={
                    isSelected
                      ? (e) => {
                          selectedMbtiYRef.current = e.nativeEvent.layout.y;
                          if (
                            visible &&
                            target !== null &&
                            !didAutoScrollRef.current &&
                            mbtiSectionYRef.current !== null
                          ) {
                            didAutoScrollRef.current = true;
                            const targetY = Math.max(
                              0,
                              mbtiSectionYRef.current + e.nativeEvent.layout.y - 120,
                            );
                            scrollRef.current?.scrollTo({ y: targetY, animated: false });
                          }
                        }
                      : undefined
                  }
                  style={({ pressed }) => [
                    styles.mbtiItem,
                    { width: mbtiItemWidth },
                    busy ? styles.disabledItem : pressed ? styles.pressedItem : null,
                  ]}
                >
                  <ChatAvatar
                    avatar={{ kind: 'mbti', id: mbti.id }}
                    size={48}
                    api={api}
                    selected={isSelected}
                  />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.mbtiLabel,
                      {
                        color: isSelected ? palette.brass : palette.ink2,
                        fontFamily: FONT.sans,
                      },
                    ]}
                  >
                    {mbti.label}
                  </Text>
                </ActionPressable>
              );
            })}
          </View>
        </ScrollView>

        {error ? (
          <Text
            testID="avatar-picker-error"
            style={[styles.errorText, { color: palette.warn, fontFamily: FONT.sans }]}
          >
            {error}
          </Text>
        ) : null}

        <View style={styles.actions}>
          <ActionPressable
            hitSlop={hitArea(44)}
            testID="avatar-pick-photo-btn"
            accessibilityRole="button"
            accessibilityLabel="从相册选"
            accessibilityState={{ disabled: busy, busy }}
            disabled={busy}
            onPress={() => void handlePickPhoto()}
            style={({ pressed }) => [
              styles.actionBtn,
              {
                backgroundColor: palette.brass,
                borderColor: palette.brass,
              },
              busy ? styles.disabledItem : pressed ? styles.pressedItem : null,
            ]}
          >
            <Text style={[styles.actionBtnText, { color: palette.on, fontFamily: FONT.sans }]}>
              从相册选
            </Text>
          </ActionPressable>

          <ActionPressable
            hitSlop={hitArea(44)}
            testID="avatar-reset-default-btn"
            accessibilityRole="button"
            accessibilityLabel="恢复默认"
            accessibilityState={{ disabled: busy, busy }}
            disabled={busy}
            onPress={() => void handleReset()}
            style={({ pressed }) => [
              styles.actionBtn,
              {
                backgroundColor: alpha(palette.ink, 0.08),
                borderColor: palette.line,
              },
              busy ? styles.disabledItem : pressed ? styles.pressedItem : null,
            ]}
          >
            <Text style={[styles.actionBtnText, { color: palette.ink, fontFamily: FONT.sans }]}>
              恢复默认
            </Text>
          </ActionPressable>
        </View>
      </View>
    </GlassModal>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  title: {
    fontSize: 19,
    lineHeight: 26,
  },
  optionsScroll: {
    maxHeight: 460,
  },
  sectionsContainer: {
    gap: SPACE[4],
    paddingVertical: 4,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  divider: {
    height: 1,
  },
  mbtiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 12,
  },
  mbtiItem: {
    alignItems: 'center',
    gap: 4,
  },
  mbtiLabel: {
    fontSize: 11,
    lineHeight: 14,
    textAlign: 'center',
  },
  optionItem: {
    width: 76,
    minHeight: 88,
    alignItems: 'center',
    gap: SPACE[2],
  },
  optionLabel: {
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
    maxWidth: 76,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 18,
  },
  actions: {
    flexDirection: 'row',
    gap: SPACE[2],
  },
  actionBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: SHAPE.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACE[4],
  },
  actionBtnText: {
    fontSize: 14,
    lineHeight: 20,
  },
  disabledItem: {
    opacity: 0.48,
  },
  pressedItem: {
    opacity: 0.78,
  },
});
