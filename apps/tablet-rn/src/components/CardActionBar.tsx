import React, { useEffect, useRef, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import { ActionPressable } from './ActionPressable';
import { toggleButtonA11y } from './webAria';
import type { ClueCard, Role } from '../data/models';
import { useAppState } from '../data/AppStateContext';
import { seatImageSource } from '../data/pageImages';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';
import { SPACE, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';
import { playSfx } from '../utils/sfx';
import { Avatar, Capsule, IconButton } from '../v2/kit';
import { mix, resolveV2Colors } from '../v2/theme';

export interface CardMoreMenuItem {
  key: string;
  testID?: string;
  label: string;
  active?: boolean;
  onPress: () => void;
}

export interface CardActionBarProps {
  card: ClueCard;
  seen: boolean;
  isRecalled: boolean;
  otherRoles: readonly Role[];
  relatedCount: number;
  relatedOpen: boolean;
  shareOpen?: boolean;
  onShareOpenChange?: (open: boolean) => void;
  moreOpen?: boolean;
  onMoreOpenChange?: (open: boolean) => void;
  moreItems?: readonly CardMoreMenuItem[];
  onBarHeightChange?: (height: number) => void;
  onPrev?: () => void;
  canPrev?: boolean;
  prevTestID?: string;
  onNext?: () => void;
  canNext?: boolean;
  nextTestID?: string;
  onFlip?: () => void;
  flipLabel?: string;
  flipDisabled?: boolean;
  flipTestID?: string;
  onToggleSeen: () => void;
  seenTestID?: string;
  onAskHost: () => void;
  onAskHostWhisper?: () => void;
  onAttachToTalkDraft?: () => void;
  onShareToRole: (role: Role) => Promise<{ ok: boolean; message: string }>;
  onToggleRelated: () => void;
}

/**
 * 卡片大图底部单颗胶囊操作栏（补稿第 1、2 节）：
 * 顺序：上一张（图标） · 翻面（图标） · 标为已看过（文字，已看过高亮） · 问主持人（文字） · 给某某看（文字） · 更多（图标） · 下一张（图标）
 * - 「给某某看」在胶囊正上方弹出单行角色浮层（小头像 + 名字，横向滚动，无标题），发出后在胶囊位置显示 2 秒轻提示「已私聊给 某某」。
 * - 「更多」向上弹出竖排文字菜单（.mo 样式）：相关记录、并排/去线索页、收藏/取消收藏、旋转。
 */
export function CardActionBar({
  card,
  seen,
  isRecalled,
  otherRoles,
  relatedCount: _relatedCount,
  relatedOpen,
  shareOpen: controlledShareOpen,
  onShareOpenChange,
  moreOpen: controlledMoreOpen,
  onMoreOpenChange,
  moreItems,
  onBarHeightChange,
  onPrev,
  canPrev = false,
  prevTestID = 'clue-zoom-prev',
  onNext,
  canNext = false,
  nextTestID = 'clue-zoom-next',
  onFlip,
  flipLabel = '翻面',
  flipDisabled = false,
  flipTestID = 'clue-zoom-flip',
  onToggleSeen,
  seenTestID = 'viewer-seen-btn',
  onAskHost,
  onAskHostWhisper,
  onAttachToTalkDraft,
  onShareToRole,
  onToggleRelated,
}: CardActionBarProps) {
  const palette = useTheme();
  const v2 = resolveV2Colors(palette.isDark, palette);
  const app = useAppState();
  const [uncontrolledShareOpen, setUncontrolledShareOpen] = useState(false);
  const [uncontrolledMoreOpen, setUncontrolledMoreOpen] = useState(false);
  const shareOpen = controlledShareOpen ?? uncontrolledShareOpen;
  const moreOpen = controlledMoreOpen ?? uncontrolledMoreOpen;
  const setShareOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(shareOpen) : next;
    if (onShareOpenChange) onShareOpenChange(resolved);
    else setUncontrolledShareOpen(resolved);
  };
  const setMoreOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(moreOpen) : next;
    if (onMoreOpenChange) onMoreOpenChange(resolved);
    else setUncontrolledMoreOpen(resolved);
  };
  const [sharingRoleId, setSharingRoleId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; isError?: boolean } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const activeCardIdRef = useRef(card.cardId);
  activeCardIdRef.current = card.cardId;

  useEffect(() => {
    setUncontrolledShareOpen(false);
    setUncontrolledMoreOpen(false);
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
    }, 2000);
  };

  const accent = v2.acc;
  const panelBg = mix(v2.pop, 0.94);
  const panelBorder = v2.hair;
  const errorInk = palette.isDark ? '#f0a08c' : palette.warn;

  const resolvedMoreItems: readonly CardMoreMenuItem[] =
    moreItems && moreItems.length > 0
      ? moreItems
      : [
          {
            key: 'related',
            testID: 'card-action-related',
            label: '相关记录',
            active: relatedOpen,
            onPress: onToggleRelated,
          },
        ];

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
      showFeedback(res.ok ? `已私聊给 ${role.displayName}` : res.message, !res.ok);
    }
  };

  const popoverShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: palette.isDark
            ? `0 16px 40px -12px ${designAlpha(APP_COLORS.black, 0.72)}, inset 0 0 0 0.5px rgba(255,255,255,0.2)`
            : '0 12px 32px -12px rgba(36, 24, 21, 0.22), inset 0 0 0 0.5px rgba(90,50,30,0.16)',
        } as unknown as ViewStyle)
      : null;

  return (
    <View pointerEvents="box-none" style={styles.wrap}>
      {shareOpen ? (
        <View
          testID="card-share-role-popover"
          style={[
            styles.rolePopover,
            {
              backgroundColor: panelBg,
              borderColor: panelBorder,
            },
            popoverShadow,
          ]}
        >
          {otherRoles.length === 0 ? (
            <Text style={[styles.popoverEmpty, { color: v2.ink3, fontFamily: FONT.serif }]}>
              本局暂无其他角色
            </Text>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.roleChips}
              keyboardShouldPersistTaps="handled"
            >
              {otherRoles.map((role) => {
                const busy = sharingRoleId === role.roleId;
                const avatarSrc =
                  role.seatImage && app?.api ? seatImageSource(app.api, role.seatImage) ?? null : null;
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
                      busy && { opacity: 0.6 },
                    ]}
                  >
                    <Avatar source={avatarSrc} name={role.displayName} size={26} decorative />
                    <Text
                      style={[
                        styles.roleChipText,
                        { color: v2.ink, fontFamily: FONT.serif },
                      ]}
                      numberOfLines={1}
                    >
                      {role.displayName}
                    </Text>
                  </ActionPressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      ) : null}

      {moreOpen ? (
        <View
          testID="card-more-menu"
          style={[
            styles.moreMenu,
            {
              backgroundColor: panelBg,
              borderColor: panelBorder,
            },
            popoverShadow,
          ]}
        >
          {resolvedMoreItems.map((item) => (
            <ActionPressable
              key={item.key}
              testID={item.testID ?? `card-more-${item.key}`}
              accessibilityRole="button"
              accessibilityLabel={item.label}
              onPress={() => {
                playSfx('tap');
                setMoreOpen(false);
                item.onPress();
              }}
              style={styles.moreMenuItem}
            >
              <Text
                style={[
                  styles.moreMenuText,
                  { color: item.active ? accent : v2.ink, fontFamily: FONT.serif },
                ]}
              >
                {item.label}
              </Text>
            </ActionPressable>
          ))}
        </View>
      ) : null}

      <View
        testID="card-action-bar-row"
        onLayout={(e) => {
          const h = Math.ceil(e.nativeEvent.layout.height);
          if (h > 0) onBarHeightChange?.(h);
        }}
      >
        {feedback ? (
          <View
            testID="card-action-feedback"
            accessibilityRole="status"
            accessibilityLiveRegion="polite"
            style={[
              styles.feedbackPill,
              {
                backgroundColor: panelBg,
                borderColor: feedback.isError ? designAlpha(errorInk, 0.5) : panelBorder,
              },
              popoverShadow,
            ]}
          >
            <Text
              style={[
                styles.feedbackText,
                { color: feedback.isError ? errorInk : v2.ink, fontFamily: FONT.serif },
              ]}
            >
              {feedback.text}
            </Text>
          </View>
        ) : (
          <Capsule style={styles.capsule}>
            {onPrev ? (
              <IconButton
                testID={prevTestID}
                icon="prv"
                label="上一张"
                size={21}
                disabled={!canPrev}
                onPress={onPrev}
              />
            ) : null}

            {onFlip ? (
              <IconButton
                testID={flipTestID}
                icon="flip"
                label={flipLabel}
                size={21}
                disabled={flipDisabled}
                onPress={onFlip}
              />
            ) : null}

            <ActionPressable
              testID={seenTestID}
              {...toggleButtonA11y(seen)}
              accessibilityLabel={seen ? '取消已看过' : '标为已看过'}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              onPress={() => {
                playSfx('tap');
                setShareOpen(false);
                setMoreOpen(false);
                onToggleSeen();
              }}
              style={[
                styles.capTextBtn,
                seen && { backgroundColor: designAlpha(accent, 0.18) },
              ]}
            >
              <Text
                style={[
                  styles.capText,
                  { color: seen ? accent : v2.ink, fontFamily: FONT.serif },
                ]}
              >
                {seen ? '取消已看过' : '标为已看过'}
              </Text>
            </ActionPressable>

            <ActionPressable
              testID="card-action-ask-host"
              accessibilityRole="button"
              accessibilityLabel={isRecalled ? '已收回，无法问主持人' : '问主持人'}
              accessibilityState={{ disabled: isRecalled }}
              disabled={isRecalled}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              onPress={() => {
                playSfx('tap');
                setShareOpen(false);
                setMoreOpen(false);
                onAskHost();
              }}
              style={[styles.capTextBtn, isRecalled && styles.disabledBtn]}
            >
              <Text style={[styles.capText, { color: v2.ink, fontFamily: FONT.serif }]}>
                问主持人
              </Text>
            </ActionPressable>

            <ActionPressable
              testID="card-action-ask-host-whisper"
              accessibilityRole="button"
              accessibilityLabel={isRecalled ? '已收回，无法私聊问主持人' : '私聊问主持人'}
              accessibilityState={{ disabled: isRecalled }}
              disabled={isRecalled}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              onPress={() => {
                playSfx('tap');
                setShareOpen(false);
                setMoreOpen(false);
                if (onAskHostWhisper) onAskHostWhisper();
                else app.askHostWithCard?.(card.cardId, 'whisper');
              }}
              style={[styles.capTextBtn, isRecalled && styles.disabledBtn]}
            >
              <Text style={[styles.capText, { color: v2.ink, fontFamily: FONT.serif }]}>
                私聊问
              </Text>
            </ActionPressable>

            <ActionPressable
              testID="card-action-attach-talk-draft"
              accessibilityRole="button"
              accessibilityLabel={isRecalled ? '已收回，无法附到群聊草稿' : '附到群聊草稿'}
              accessibilityState={{ disabled: isRecalled }}
              disabled={isRecalled}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              onPress={() => {
                playSfx('tap');
                setShareOpen(false);
                setMoreOpen(false);
                if (onAttachToTalkDraft) {
                  onAttachToTalkDraft();
                } else {
                  app.prefillComposer?.({
                    target: 'talk',
                    cardId: card.cardId,
                    mentionHost: false,
                  });
                  app.select?.('talk');
                }
              }}
              style={[styles.capTextBtn, isRecalled && styles.disabledBtn]}
            >
              <Text style={[styles.capText, { color: v2.ink, fontFamily: FONT.serif }]}>
                附到群聊草稿
              </Text>
            </ActionPressable>

            <ActionPressable
              testID="card-action-share-role"
              {...toggleButtonA11y(shareOpen, { disabled: isRecalled })}
              accessibilityLabel={isRecalled ? '已收回，无法给某某看' : '给某某看'}
              disabled={isRecalled}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              onPress={() => {
                playSfx('tap');
                setMoreOpen(false);
                setShareOpen((prev) => !prev);
              }}
              style={[
                styles.capTextBtn,
                shareOpen && { backgroundColor: designAlpha(accent, 0.18) },
                isRecalled && styles.disabledBtn,
              ]}
            >
              <Text
                style={[
                  styles.capText,
                  { color: shareOpen ? accent : v2.ink, fontFamily: FONT.serif },
                ]}
              >
                给某某看
              </Text>
            </ActionPressable>

            <IconButton
              testID="card-action-more"
              icon="more"
              label="更多"
              size={21}
              on={moreOpen || relatedOpen}
              onPress={() => {
                playSfx('tap');
                setShareOpen(false);
                setMoreOpen((prev) => !prev);
              }}
            />

            {onNext ? (
              <IconButton
                testID={nextTestID}
                icon="nxt"
                label="下一张"
                size={21}
                disabled={!canNext}
                onPress={onNext}
              />
            ) : null}
          </Capsule>
        )}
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
  capsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 8,
    maxWidth: '100%',
  },
  capTextBtn: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  capText: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  disabledBtn: {
    opacity: 0.42,
  },
  rolePopover: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 720,
    alignItems: 'center',
  },
  popoverEmpty: {
    fontSize: 14,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  roleChips: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    gap: 4,
  },
  roleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 20,
    flexShrink: 0,
  },
  roleChipText: {
    fontSize: 15,
    fontWeight: '600',
  },
  moreMenu: {
    minWidth: 164,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'stretch',
  },
  moreMenuItem: {
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 12,
    justifyContent: 'center',
  },
  moreMenuText: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  feedbackPill: {
    height: 48,
    paddingHorizontal: 26,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  feedbackText: {
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
});
