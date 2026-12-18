import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { ActionPressable } from './ActionPressable';
import { GlassSurface } from './GlassSurface';
import { toggleButtonA11y } from './webAria';
import type { ClueCard, Role } from '../data/models';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';
import { SPACE, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';
import { playSfx } from '../utils/sfx';

export interface CardActionBarProps {
  card: ClueCard;
  seen: boolean;
  isRecalled: boolean;
  otherRoles: readonly Role[];
  relatedCount: number;
  relatedOpen: boolean;
  shareOpen?: boolean;
  onShareOpenChange?: (open: boolean) => void;
  onBarHeightChange?: (height: number) => void;
  onToggleSeen: () => void;
  seenTestID?: string;
  onAskHost: () => void;
  onShareToRole: (role: Role) => Promise<{ ok: boolean; message: string }>;
  onToggleRelated: () => void;
}

const ACCENT_GOLD = '#edd19a';
const INK_GREEN_PANEL = 'rgba(20, 29, 25, 0.96)';

/**
 * 卡片大图底部操作栏：保留「标为已看过」，并列「问主持人」「给某某看」「相关记录」。
 * 所有动作均不抢占卡面手势（点击翻面、420ms 长按翻面、双指缩放、点空白关闭）。
 */
export function CardActionBar({
  card,
  seen,
  isRecalled,
  otherRoles,
  relatedCount,
  relatedOpen,
  shareOpen: controlledShareOpen,
  onShareOpenChange,
  onBarHeightChange,
  onToggleSeen,
  seenTestID = 'viewer-seen-btn',
  onAskHost,
  onShareToRole,
  onToggleRelated,
}: CardActionBarProps) {
  const palette = useTheme();
  const [uncontrolledShareOpen, setUncontrolledShareOpen] = useState(false);
  const shareOpen = controlledShareOpen ?? uncontrolledShareOpen;
  const setShareOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(shareOpen) : next;
    if (onShareOpenChange) {
      onShareOpenChange(resolved);
    } else {
      setUncontrolledShareOpen(resolved);
    }
  };
  const [sharingRoleId, setSharingRoleId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; isError?: boolean } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const activeCardIdRef = useRef(card.cardId);
  activeCardIdRef.current = card.cardId;

  useEffect(() => {
    setUncontrolledShareOpen(false);
    setSharingRoleId(null);
    setFeedback(null);
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, [card.cardId]);

  useEffect(
    () => () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const showFeedback = (text: string, isError = false) => {
    if (!mountedRef.current) return;
    setFeedback({ text, isError });
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      if (mountedRef.current) setFeedback(null);
    }, 3200);
  };

  const accent = palette.isDark ? ACCENT_GOLD : palette.brass;
  const panelBg = palette.isDark ? INK_GREEN_PANEL : palette.panel;
  const panelBorder = designAlpha(accent, palette.isDark ? 0.28 : 0.35);

  const relatedLabel = useMemo(
    () => (relatedCount > 0 ? `相关记录 ${relatedCount}` : '相关记录'),
    [relatedCount],
  );

  const handleSelectRole = async (role: Role) => {
    if (sharingRoleId) return;
    const requestCardId = card.cardId;
    playSfx('tap');
    setSharingRoleId(role.roleId);
    let res: { ok: boolean; message: string } | null = null;
    try {
      res = await onShareToRole(role);
    } catch {
      res = { ok: false, message: '发送失败，请稍后重试' };
    } finally {
      if (mountedRef.current && activeCardIdRef.current === requestCardId) {
        setSharingRoleId(null);
      }
    }
    if (!mountedRef.current || activeCardIdRef.current !== requestCardId) return;
    setShareOpen(false);
    if (res) {
      showFeedback(res.message, !res.ok);
    }
  };

  return (
    <View pointerEvents="box-none" style={styles.wrap}>
      {feedback ? (
        <View
          testID="card-action-feedback"
          accessibilityRole="status"
          style={[
            styles.feedbackPill,
            {
              backgroundColor: panelBg,
              borderColor: feedback.isError ? designAlpha(palette.warn, 0.55) : panelBorder,
            },
          ]}
        >
          <Text
            style={[
              styles.feedbackText,
              { color: feedback.isError ? palette.warn : accent, fontFamily: FONT.serif },
            ]}
          >
            {feedback.text}
          </Text>
        </View>
      ) : null}

      {shareOpen ? (
        <View
          testID="card-share-role-popover"
          style={[
            styles.rolePopover,
            {
              backgroundColor: panelBg,
              borderColor: panelBorder,
            },
            Platform.OS === 'web'
              ? ({
                  boxShadow: `0 16px 36px -12px ${designAlpha(APP_COLORS.black, 0.72)}`,
                } as unknown as ViewStyle)
              : null,
          ]}
        >
          <Text style={[styles.popoverTitle, { color: palette.ink2, fontFamily: FONT.serif }]}>
            私聊发给哪位角色
          </Text>
          {otherRoles.length === 0 ? (
            <Text style={[styles.popoverEmpty, { color: palette.ink3, fontFamily: FONT.serif }]}>
              本局暂无其他角色
            </Text>
          ) : (
            <View style={styles.roleChips}>
              {otherRoles.map((role) => {
                const busy = sharingRoleId === role.roleId;
                return (
                  <ActionPressable
                    key={role.roleId}
                    testID={`card-share-role-${role.roleId}`}
                    accessibilityRole="button"
                    accessibilityLabel={`私聊发给 ${role.displayName}`}
                    disabled={Boolean(sharingRoleId)}
                    onPress={() => void handleSelectRole(role)}
                    style={[
                      styles.roleChip,
                      {
                        backgroundColor: designAlpha(accent, busy ? 0.24 : 0.12),
                        borderColor: designAlpha(accent, 0.36),
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.roleChipText,
                        { color: palette.ink, fontFamily: FONT.serif },
                      ]}
                      numberOfLines={1}
                    >
                      {busy ? '发送中…' : role.displayName}
                    </Text>
                  </ActionPressable>
                );
              })}
            </View>
          )}
        </View>
      ) : null}

      <View
        testID="card-action-bar-row"
        style={styles.barRow}
        onLayout={(e) => {
          const h = Math.ceil(e.nativeEvent.layout.height);
          if (h > 0) onBarHeightChange?.(h);
        }}
      >
        <ActionPressable
          testID={seenTestID}
          {...toggleButtonA11y(seen)}
          accessibilityLabel={seen ? '取消已看过' : '标为已看过'}
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
          onPress={() => {
            playSfx('tap');
            onToggleSeen();
          }}
        >
          {seen ? (
            <View style={[styles.actionBtn, styles.seenBtnActive, { backgroundColor: palette.brass }]}>
              <Text style={[styles.actionText, { color: palette.on, fontFamily: FONT.sans }]}>
                取消已看过
              </Text>
            </View>
          ) : (
            <GlassSurface borderRadius={20} style={styles.actionBtn}>
              <Text style={[styles.actionText, { color: palette.ink, fontFamily: FONT.sans }]}>
                标为已看过
              </Text>
            </GlassSurface>
          )}
        </ActionPressable>

        <ActionPressable
          testID="card-action-ask-host"
          accessibilityRole="button"
          accessibilityLabel={isRecalled ? '已收回，无法问主持人' : '问主持人'}
          accessibilityState={{ disabled: isRecalled }}
          disabled={isRecalled}
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
          onPress={() => {
            playSfx('tap');
            setShareOpen(false);
            onAskHost();
          }}
          style={isRecalled ? styles.disabledBtn : undefined}
        >
          <GlassSurface borderRadius={20} style={styles.actionBtn}>
            <Text style={[styles.actionText, { color: accent, fontFamily: FONT.serif }]}>
              问主持人
            </Text>
          </GlassSurface>
        </ActionPressable>

        <ActionPressable
          testID="card-action-share-role"
          {...toggleButtonA11y(shareOpen, { disabled: isRecalled })}
          accessibilityLabel={isRecalled ? '已收回，无法给某某看' : '给某某看'}
          disabled={isRecalled}
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
          onPress={() => {
            playSfx('tap');
            setShareOpen((prev) => !prev);
          }}
          style={isRecalled ? styles.disabledBtn : undefined}
        >
          <GlassSurface
            borderRadius={20}
            style={[
              styles.actionBtn,
              shareOpen && { backgroundColor: designAlpha(accent, 0.2) },
            ]}
          >
            <Text
              style={[
                styles.actionText,
                { color: shareOpen ? accent : palette.ink, fontFamily: FONT.serif },
              ]}
            >
              给某某看
            </Text>
          </GlassSurface>
        </ActionPressable>

        <ActionPressable
          testID="card-action-related"
          {...toggleButtonA11y(relatedOpen)}
          accessibilityLabel="相关记录"
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
          onPress={() => {
            playSfx('tap');
            setShareOpen(false);
            onToggleRelated();
          }}
        >
          <GlassSurface
            borderRadius={20}
            style={[
              styles.actionBtn,
              relatedOpen && { backgroundColor: designAlpha(accent, 0.2) },
            ]}
          >
            <Text
              style={[
                styles.actionText,
                { color: relatedOpen ? accent : palette.ink, fontFamily: FONT.serif },
              ]}
            >
              {relatedLabel}
            </Text>
          </GlassSurface>
        </ActionPressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    gap: SPACE[2],
    maxWidth: '100%',
  },
  barRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACE[2],
  },
  actionBtn: {
    height: 40,
    paddingHorizontal: SPACE[4],
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seenBtnActive: {
    paddingHorizontal: SPACE[4],
  },
  actionText: {
    fontSize: 14,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  disabledBtn: {
    opacity: 0.42,
  },
  rolePopover: {
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[3],
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    minWidth: 220,
    maxWidth: 420,
    gap: SPACE[2],
    alignItems: 'center',
  },
  popoverTitle: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.6,
  },
  popoverEmpty: {
    fontSize: 13,
    paddingVertical: SPACE[1],
  },
  roleChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: SPACE[2],
  },
  roleChip: {
    paddingHorizontal: SPACE[3],
    paddingVertical: SPACE[2],
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    minHeight: 36,
    justifyContent: 'center',
  },
  roleChipText: {
    fontSize: 14,
    fontWeight: '500',
  },
  feedbackPill: {
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[2],
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
  feedbackText: {
    fontSize: 13,
    fontWeight: '500',
  },
});
