import React from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { ActionPressable } from './ActionPressable';
import { WebDialogContainer } from './WebDialogContainer';
import { useAndroidBack } from './androidSystemUi';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';
import { SPACE } from '../theme/design';
import { MODAL_ORIENTATIONS } from '../utils/modalOrientations';
import { playSfx } from '../utils/sfx';
import { mix, resolveV2Colors } from '../v2/theme';

export interface MessageBodyMenuTarget {
  id: string;
  channel: 'talk' | 'whisper';
  speakerName: string;
  text: string;
  roleId?: string | null;
  cardId?: string | null;
}

export interface MessageBodyMenuProps {
  target: MessageBodyMenuTarget | null;
  onFollowUp: (target: MessageBodyMenuTarget) => void;
  onReply: (target: MessageBodyMenuTarget) => void;
  onSaveNote: (target: MessageBodyMenuTarget) => void;
  onClose: () => void;
}

/**
 * 消息气泡正文长按菜单：「追问 · 回复 · 记下」
 * 无确认弹窗，沿用第二版深墨绿/暖金纸张双主题令牌与宋体质感。
 */
export function MessageBodyMenu({
  target,
  onFollowUp,
  onReply,
  onSaveNote,
  onClose,
}: MessageBodyMenuProps) {
  const palette = useTheme();
  const v2 = resolveV2Colors(palette.isDark, palette);
  const visible = target !== null;

  useAndroidBack(95, visible, () => {
    onClose();
    return true;
  });

  if (!target) return null;

  const accent = v2.acc;
  const pillBg = mix(v2.pop, 0.96);
  const borderColor = mix(accent, palette.isDark ? 0.34 : 0.42);
  const dividerColor = v2.hair;
  const backdropBg = `rgba(${v2.veil}, ${palette.isDark ? 0.52 : 0.36})`;
  const cleanPreview = target.text.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
  const excerpt =
    cleanPreview.length > 56
      ? `${cleanPreview.slice(0, 56)}…`
      : cleanPreview;

  return (
    <Modal supportedOrientations={MODAL_ORIENTATIONS}
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <WebDialogContainer
        visible
        onClose={onClose}
        accessibilityLabel="消息操作菜单"
        style={styles.root}
      >
        <Pressable
          testID="message-body-menu-backdrop"
          accessibilityRole="button"
          accessibilityLabel="关闭消息操作菜单"
          onPress={onClose}
          style={[styles.backdrop, { backgroundColor: backdropBg }]}
        />

        <View
          testID="message-body-menu"
          style={[
            styles.card,
            {
              backgroundColor: pillBg,
              borderColor,
            },
            Platform.OS === 'web'
              ? ({
                  boxShadow: palette.isDark
                    ? '0 18px 46px -14px rgba(0, 0, 0, 0.78)'
                    : '0 18px 42px -16px rgba(36, 24, 21, 0.24)',
                } as unknown as ViewStyle)
              : null,
          ]}
        >
          <View style={styles.previewWrap}>
            <Text style={[styles.speakerText, { color: accent, fontFamily: FONT.serif }]} numberOfLines={1}>
              {target.speakerName}
            </Text>
            <Text style={[styles.excerptText, { color: v2.ink2, fontFamily: FONT.serif }]} numberOfLines={2}>
              {excerpt}
            </Text>
          </View>

          <View style={[styles.actionsRow, { borderTopColor: dividerColor }]}>
            <ActionPressable
              testID="message-menu-followup"
              accessibilityRole="button"
              accessibilityLabel="追问"
              onPress={() => {
                playSfx('tap');
                onFollowUp(target);
              }}
              style={styles.actionItem}
            >
              <Text style={[styles.actionLabel, { color: accent, fontFamily: FONT.serif }]}>
                追问
              </Text>
            </ActionPressable>

            <View style={[styles.verticalSep, { backgroundColor: dividerColor }]} />

            <ActionPressable
              testID="message-menu-reply"
              accessibilityRole="button"
              accessibilityLabel="回复"
              onPress={() => {
                playSfx('tap');
                onReply(target);
              }}
              style={styles.actionItem}
            >
              <Text style={[styles.actionLabel, { color: v2.ink, fontFamily: FONT.serif }]}>
                回复
              </Text>
            </ActionPressable>

            <View style={[styles.verticalSep, { backgroundColor: dividerColor }]} />

            <ActionPressable
              testID="message-menu-note"
              accessibilityRole="button"
              accessibilityLabel="记下"
              onPress={() => {
                playSfx('tap');
                onSaveNote(target);
              }}
              style={styles.actionItem}
            >
              <Text style={[styles.actionLabel, { color: v2.ink, fontFamily: FONT.serif }]}>
                记下
              </Text>
            </ActionPressable>
          </View>
        </View>
      </WebDialogContainer>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACE[5],
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  previewWrap: {
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[3],
    gap: 4,
  },
  speakerText: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  excerptText: {
    fontSize: 14,
    lineHeight: 20,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  actionItem: {
    flex: 1,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: 0.8,
  },
  verticalSep: {
    width: StyleSheet.hairlineWidth,
    height: 22,
  },
});
