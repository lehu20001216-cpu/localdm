import React from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActionPressable } from './ActionPressable';
import { WebDialogContainer } from './WebDialogContainer';
import { useAndroidBack } from './androidSystemUi';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';
import { MODAL_ORIENTATIONS } from '../utils/modalOrientations';
import { playSfx } from '../utils/sfx';
import { mix, resolveV2Colors } from '../v2/theme';

export interface MessageAnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MessageBodyMenuTarget {
  id: string;
  channel: 'talk' | 'whisper';
  speakerName: string;
  text: string;
  roleId?: string | null;
  cardId?: string | null;
  anchorRect?: MessageAnchorRect | null;
}

export interface MessageBodyMenuProps {
  target: MessageBodyMenuTarget | null;
  onFollowUp: (target: MessageBodyMenuTarget) => void;
  onReply: (target: MessageBodyMenuTarget) => void;
  onSaveNote: (target: MessageBodyMenuTarget) => void;
  onClose: () => void;
}

const MENU_EST_WIDTH = 216;
const MENU_EST_HEIGHT = 42;
const MENU_GAP = 10;

/**
 * 消息气泡正文长按菜单（补稿第 4 节）：
 * 对照黑板时间线稿事件菜单样式，深色单行胶囊「追问 · 回复 · 记下」。
 * 默认出现在气泡上方，不压住正文首行；靠屏幕上沿时自动改到气泡下方。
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
  const { width: winW, height: winH } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const visible = target !== null;

  useAndroidBack(95, visible, () => {
    onClose();
    return true;
  });

  if (!target) return null;

  const menuBg = palette.isDark ? 'rgba(58, 58, 60, 0.96)' : mix(v2.pop, 0.97);
  const borderColor = palette.isDark ? 'rgba(255, 255, 255, 0.16)' : v2.hair;
  const dividerColor = palette.isDark ? 'rgba(255, 255, 255, 0.18)' : v2.hair;
  const textColor = palette.isDark ? '#FFFFFF' : v2.ink;

  const anchor = target.anchorRect;
  let placedBelow = false;
  let posStyle: ViewStyle | null = null;
  if (anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)) {
    const topSafe = Math.max(16, insets.top + 12);
    const bottomSafe = Math.max(16, insets.bottom + 12);
    const aboveTop = anchor.y - MENU_EST_HEIGHT - MENU_GAP;
    if (aboveTop < topSafe) {
      placedBelow = true;
      const belowTop = Math.min(
        winH - MENU_EST_HEIGHT - bottomSafe,
        anchor.y + anchor.height + MENU_GAP,
      );
      const left = Math.max(
        12,
        Math.min(winW - MENU_EST_WIDTH - 12, anchor.x + anchor.width / 2 - MENU_EST_WIDTH / 2),
      );
      posStyle = { position: 'absolute', top: Math.max(topSafe, belowTop), left };
    } else {
      const left = Math.max(
        12,
        Math.min(winW - MENU_EST_WIDTH - 12, anchor.x + anchor.width / 2 - MENU_EST_WIDTH / 2),
      );
      posStyle = { position: 'absolute', top: aboveTop, left };
    }
  }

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
        style={[styles.root, !posStyle && styles.centered]}
      >
        <Pressable
          testID="message-body-menu-backdrop"
          accessibilityRole="button"
          accessibilityLabel="关闭消息操作菜单"
          onPress={onClose}
          style={styles.backdrop}
        />

        <View
          testID="message-body-menu"
          style={[
            styles.menuWrap,
            posStyle,
          ]}
        >
          <View
            style={[
              styles.menuPill,
              {
                backgroundColor: menuBg,
                borderColor,
              },
              Platform.OS === 'web'
                ? ({
                    boxShadow: palette.isDark
                      ? '0 8px 30px rgba(0, 0, 0, 0.5)'
                      : '0 8px 26px rgba(36, 24, 21, 0.2)',
                  } as unknown as ViewStyle)
                : null,
            ]}
          >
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
              <Text style={[styles.actionLabel, { color: textColor, fontFamily: FONT.sans }]}>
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
              <Text style={[styles.actionLabel, { color: textColor, fontFamily: FONT.sans }]}>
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
              <Text style={[styles.actionLabel, { color: textColor, fontFamily: FONT.sans }]}>
                记下
              </Text>
            </ActionPressable>
          </View>

          {posStyle ? (
            <View
              pointerEvents="none"
              style={[
                styles.pointer,
                placedBelow
                  ? [styles.pointerUp, { borderBottomColor: menuBg }]
                  : [styles.pointerDown, { borderTopColor: menuBg }],
              ]}
            />
          ) : null}
        </View>
      </WebDialogContainer>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'transparent',
  },
  menuWrap: {
    alignItems: 'center',
  },
  menuPill: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  actionItem: {
    minWidth: 68,
    height: 40,
    paddingHorizontal: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    fontSize: 15,
    fontWeight: '500',
  },
  verticalSep: {
    width: StyleSheet.hairlineWidth,
    height: 20,
  },
  pointer: {
    width: 0,
    height: 0,
    borderLeftWidth: 7,
    borderRightWidth: 7,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  pointerDown: {
    borderTopWidth: 7,
  },
  pointerUp: {
    position: 'absolute',
    top: -7,
    borderBottomWidth: 7,
  },
});
