import React, { useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type ViewStyle,
} from 'react-native';
import { ActionPressable } from './ActionPressable';
import type { CardRelatedMessage } from '../data/appState';
import type { NotebookEntry } from '../data/readerNotes';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';
import { SPACE } from '../theme/design';
import { playSfx } from '../utils/sfx';
import { mix, resolveV2Colors } from '../v2/theme';

export interface CardRelatedRecordsSheetProps {
  /** 顶部标题，默认「相关记录」。 */
  title?: string;
  /** 卡片标识（仅用于无障碍语境，不在界面展示副标题）。 */
  cardTitle?: string;
  /** 是否显示「我附过这张卡的消息」段；按人物记笔记抽屉设为 false，只显示「笔记」段。 */
  showMessagesSection?: boolean;
  /** 笔记段标题，默认「挂在这张卡上的笔记」。 */
  notesSectionTitle?: string;
  messages: readonly CardRelatedMessage[];
  notes: readonly NotebookEntry[];
  onJumpToChannel: (channel: 'talk' | 'whisper', sequence?: number) => void;
  onAddNote: (text: string) => boolean;
  onClose: () => void;
}

function formatMessageTime(date: Date | undefined): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function getRelatedDrawerWidth(winW: number): number {
  return Math.round(Math.max(300, Math.min(470, winW / 3)));
}

/**
 * 右侧抽屉：「相关记录」或「关于 TA 的笔记」。
 * - 抽屉宽约屏宽三分之一，右滑关闭，卡片/时间线留在左侧可见。
 * - 顶部只写标题，不写数量与说明行；空段只写一行灰字「还没有」。
 */
export function CardRelatedRecordsSheet({
  title = '相关记录',
  showMessagesSection = true,
  notesSectionTitle = '挂在这张卡上的笔记',
  messages,
  notes,
  onJumpToChannel,
  onAddNote,
  onClose,
}: CardRelatedRecordsSheetProps) {
  const palette = useTheme();
  const v2 = resolveV2Colors(palette.isDark, palette);
  const { width: winW } = useWindowDimensions();
  const [noteDraft, setNoteDraft] = useState('');
  const [addedHint, setAddedHint] = useState<string | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gesture) =>
          gesture.dx > 18 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.4,
        onPanResponderRelease: (_evt, gesture) => {
          if (gesture.dx > 64 || gesture.vx > 0.65) {
            onCloseRef.current();
          }
        },
      }),
    [],
  );

  const drawerWidth = getRelatedDrawerWidth(winW);
  const accent = v2.acc;
  const sheetBg = mix(v2.pop, 0.97);
  const itemBg = v2.soft;

  const handleSubmitNote = () => {
    const trimmed = noteDraft.trim();
    if (!trimmed) return;
    playSfx('tap');
    const ok = onAddNote(trimmed);
    if (ok) {
      setNoteDraft('');
      setAddedHint(null);
    } else {
      setAddedHint('认领角色后可记录笔记');
    }
  };

  return (
    <View
      testID="card-related-records-sheet"
      accessibilityLabel={title}
      {...panResponder.panHandlers}
      style={[
        styles.drawer,
        {
          width: drawerWidth,
          backgroundColor: sheetBg,
          borderLeftColor: v2.hair,
        },
        Platform.OS === 'web'
          ? ({
              boxShadow: palette.isDark
                ? '-30px 0 80px rgba(0, 0, 0, 0.5)'
                : '-24px 0 60px rgba(36, 24, 21, 0.16)',
            } as unknown as ViewStyle)
          : null,
      ]}
    >
      <View style={styles.header}>
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: v2.ink, fontFamily: FONT.serif }]}
          numberOfLines={1}
        >
          {title}
        </Text>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {showMessagesSection ? (
          <View style={styles.section}>
            <Text
              accessibilityRole="header"
              style={[styles.sectionTitle, { color: v2.ink3, fontFamily: FONT.serif }]}
            >
              我附过这张卡的消息
            </Text>
            {messages.length === 0 ? (
              <Text style={[styles.emptyText, { color: v2.ink3, fontFamily: FONT.serif }]}>
                还没有
              </Text>
            ) : (
              messages.map((msg) => {
                const timeText = formatMessageTime(msg.createdAt);
                return (
                  <ActionPressable
                    key={msg.id}
                    testID={`related-msg-${msg.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={`跳到${msg.channel === 'whisper' ? '私聊' : '公聊'}查看：${msg.text}`}
                    onPress={() => {
                      playSfx('tap');
                      onJumpToChannel(msg.channel, msg.sequence);
                    }}
                    style={[
                      styles.bubbleItem,
                      { backgroundColor: itemBg, borderColor: v2.hair },
                    ]}
                  >
                    {timeText ? (
                      <Text style={[styles.bubbleTime, { color: v2.ink3, fontFamily: FONT.sans }]}>
                        {timeText}
                      </Text>
                    ) : null}
                    <Text
                      style={[styles.bubbleBody, { color: v2.ink, fontFamily: FONT.sans }]}
                      numberOfLines={2}
                    >
                      {msg.text || '附带了这张线索卡'}
                    </Text>
                  </ActionPressable>
                );
              })
            )}
          </View>
        ) : null}

        <View style={[styles.section, styles.notesSection]}>
          <Text
            accessibilityRole="header"
            style={[styles.sectionTitle, { color: v2.ink3, fontFamily: FONT.serif }]}
          >
            {notesSectionTitle}
          </Text>
          {notes.length === 0 ? (
            <Text style={[styles.emptyText, { color: v2.ink3, fontFamily: FONT.serif }]}>
              还没有
            </Text>
          ) : (
            notes.map((entry) => (
              <View
                key={entry.id}
                testID={`related-note-${entry.id}`}
                style={[styles.bubbleItem, { backgroundColor: itemBg, borderColor: v2.hair }]}
              >
                {entry.quote ? (
                  <Text
                    style={[styles.quoteText, { color: v2.ink2, fontFamily: FONT.serif }]}
                    numberOfLines={2}
                  >
                    {entry.speakerName ? `${entry.speakerName}：` : ''}「{entry.quote}」
                  </Text>
                ) : null}
                {entry.text ? (
                  <Text style={[styles.bubbleBody, { color: v2.ink, fontFamily: FONT.sans }]}>
                    {entry.text}
                  </Text>
                ) : null}
                {entry.phaseTitle || entry.createdAt ? (
                  <Text style={[styles.noteMeta, { color: v2.ink3, fontFamily: FONT.sans }]}>
                    {[entry.phaseTitle, entry.createdAt].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
              </View>
            ))
          )}
        </View>
      </ScrollView>

      <View
        style={[styles.composerBar, { borderTopColor: v2.hair }]}
      >
        {addedHint ? (
          <Text accessibilityRole="status" style={[styles.addedHint, { color: accent, fontFamily: FONT.serif }]}>
            {addedHint}
          </Text>
        ) : null}
        <View style={styles.quickAddRow}>
          <TextInput
            testID="card-related-note-input"
            accessibilityLabel={showMessagesSection ? '给这张线索卡新增笔记' : '新增笔记'}
            value={noteDraft}
            onChangeText={(v) => {
              setNoteDraft(v);
              if (addedHint) setAddedHint(null);
            }}
            placeholder="记一条"
            placeholderTextColor={v2.ink3}
            maxLength={240}
            returnKeyType="done"
            onSubmitEditing={handleSubmitNote}
            style={[
              styles.noteInput,
              {
                color: v2.ink,
                borderBottomColor: noteDraft.trim().length > 0 ? accent : v2.hair,
                fontFamily: FONT.serif,
              },
            ]}
          />
          <ActionPressable
            testID="card-related-note-submit"
            accessibilityRole="button"
            accessibilityLabel="记下"
            disabled={noteDraft.trim().length === 0}
            onPress={handleSubmitNote}
            style={styles.addBtn}
          >
            <Text
              style={[
                styles.addBtnText,
                {
                  color: noteDraft.trim().length > 0 ? accent : v2.ink3,
                  fontFamily: FONT.serif,
                },
              ]}
            >
              记下
            </Text>
          </ActionPressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  drawer: {
    position: 'absolute',
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 65,
    borderLeftWidth: StyleSheet.hairlineWidth,
    paddingTop: 40,
    paddingHorizontal: 32,
    paddingBottom: 28,
    display: 'flex',
    flexDirection: 'column',
  },
  header: {
    paddingBottom: SPACE[4],
  },
  title: {
    fontSize: 28,
    fontWeight: '600',
    letterSpacing: 0.6,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    gap: SPACE[6],
    paddingBottom: SPACE[4],
  },
  section: {
    gap: SPACE[2],
  },
  notesSection: {
    gap: SPACE[2],
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '500',
    letterSpacing: 0.5,
  },
  emptyText: {
    fontSize: 15,
    paddingVertical: SPACE[1],
  },
  bubbleItem: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  bubbleTime: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  bubbleBody: {
    fontSize: 14,
    lineHeight: 20,
  },
  quoteText: {
    fontSize: 13,
    lineHeight: 19,
  },
  noteMeta: {
    fontSize: 11,
  },
  composerBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: SPACE[3],
    gap: SPACE[2],
  },
  quickAddRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[3],
  },
  noteInput: {
    flex: 1,
    minHeight: 40,
    paddingVertical: 6,
    borderBottomWidth: 1,
    fontSize: 16,
  },
  addBtn: {
    height: 40,
    paddingHorizontal: SPACE[2],
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtnText: {
    fontSize: 16,
    fontWeight: '600',
  },
  addedHint: {
    fontSize: 13,
  },
});
