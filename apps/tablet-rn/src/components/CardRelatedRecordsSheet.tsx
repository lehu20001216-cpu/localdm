import React, { useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import { ActionPressable } from './ActionPressable';
import { AppIcon } from './AppIcon';
import type { CardRelatedMessage } from '../data/appState';
import type { NotebookEntry } from '../data/readerNotes';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';
import { SPACE, alpha as designAlpha } from '../theme/design';
import { APP_COLORS } from '../theme/appColors';
import { playSfx } from '../utils/sfx';

export interface CardRelatedRecordsSheetProps {
  cardTitle: string;
  messages: readonly CardRelatedMessage[];
  notes: readonly NotebookEntry[];
  onJumpToChannel: (channel: 'talk' | 'whisper', sequence?: number) => void;
  onAddNote: (text: string) => boolean;
  onClose: () => void;
}

const ACCENT_GOLD = '#edd19a';
const INK_GREEN_SHEET = 'rgba(18, 26, 22, 0.96)';

/**
 * 卡片大图「相关记录」面板：
 * 1）我附过这张卡的消息（公聊 + 私聊，点开跳到对应对话）；
 * 2）挂在这张卡上的笔记（NotebookEntry，支持面板内快速新增）。
 */
export function CardRelatedRecordsSheet({
  cardTitle,
  messages,
  notes,
  onJumpToChannel,
  onAddNote,
  onClose,
}: CardRelatedRecordsSheetProps) {
  const palette = useTheme();
  const [noteDraft, setNoteDraft] = useState('');
  const [addedHint, setAddedHint] = useState<string | null>(null);

  const accent = palette.isDark ? ACCENT_GOLD : palette.brass;
  const sheetBg = palette.isDark ? INK_GREEN_SHEET : palette.panel;
  const borderColor = designAlpha(accent, palette.isDark ? 0.28 : 0.34);
  const itemBg = palette.isDark
    ? 'rgba(236, 232, 222, 0.06)'
    : designAlpha(palette.ink, 0.05);

  const handleSubmitNote = () => {
    const trimmed = noteDraft.trim();
    if (!trimmed) return;
    playSfx('tap');
    const ok = onAddNote(trimmed);
    if (ok) {
      setNoteDraft('');
      setAddedHint('已记入这张卡的笔记');
    } else {
      setAddedHint('认领角色后可记录笔记');
    }
  };

  return (
    <View
      testID="card-related-records-sheet"
      style={[
        styles.sheet,
        {
          backgroundColor: sheetBg,
          borderColor,
        },
        Platform.OS === 'web'
          ? ({
              boxShadow: `0 24px 60px -18px ${designAlpha(APP_COLORS.black, 0.8)}`,
            } as unknown as ViewStyle)
          : null,
      ]}
    >
      <View style={styles.header}>
        <View style={styles.headerTextWrap}>
          <Text style={[styles.title, { color: accent, fontFamily: FONT.serif }]} numberOfLines={1}>
            相关记录
          </Text>
          <Text style={[styles.subtitle, { color: palette.ink3, fontFamily: FONT.serif }]} numberOfLines={1}>
            {cardTitle}
          </Text>
        </View>
        <ActionPressable
          testID="card-related-close"
          accessibilityRole="button"
          accessibilityLabel="收起相关记录"
          onPress={() => {
            playSfx('tap');
            onClose();
          }}
          style={styles.closeBtn}
        >
          <AppIcon name="x" size={16} color={palette.ink2} />
        </ActionPressable>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: palette.ink2, fontFamily: FONT.serif }]}>
            我附过这张卡的消息（{messages.length}）
          </Text>
          {messages.length === 0 ? (
            <Text style={[styles.emptyText, { color: palette.ink3, fontFamily: FONT.serif }]}>
              还没有在对话里附过这张卡
            </Text>
          ) : (
            messages.map((msg) => (
              <ActionPressable
                key={msg.id}
                testID={`related-msg-${msg.id}`}
                accessibilityRole="button"
                accessibilityLabel={`跳到${msg.channel === 'whisper' ? '私聊' : '公聊'}查看：${msg.text}`}
                onPress={() => {
                  playSfx('tap');
                  onJumpToChannel(msg.channel, msg.sequence);
                }}
                style={[styles.recordItem, { backgroundColor: itemBg, borderColor: designAlpha(accent, 0.16) }]}
              >
                <View style={styles.recordMetaRow}>
                  <Text style={[styles.channelTag, { color: accent, fontFamily: FONT.serif }]}>
                    {msg.channel === 'whisper' ? '私聊' : '公聊'}
                  </Text>
                  <Text style={[styles.jumpHint, { color: palette.ink3, fontFamily: FONT.sans }]}>
                    去对应对话
                  </Text>
                </View>
                <Text style={[styles.recordBody, { color: palette.ink, fontFamily: FONT.sans }]} numberOfLines={3}>
                  {msg.text || '（附带了这张线索卡）'}
                </Text>
              </ActionPressable>
            ))
          )}
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: palette.ink2, fontFamily: FONT.serif }]}>
            挂在这张卡上的笔记（{notes.length}）
          </Text>
          <View style={styles.quickAddRow}>
            <TextInput
              testID="card-related-note-input"
              accessibilityLabel="给这张线索卡新增笔记"
              value={noteDraft}
              onChangeText={(v) => {
                setNoteDraft(v);
                if (addedHint) setAddedHint(null);
              }}
              placeholder="写一句关于这张卡的想法…"
              placeholderTextColor={palette.ink3}
              maxLength={240}
              returnKeyType="done"
              onSubmitEditing={handleSubmitNote}
              style={[
                styles.noteInput,
                {
                  color: palette.ink,
                  backgroundColor: itemBg,
                  borderColor: designAlpha(accent, 0.24),
                  fontFamily: FONT.sans,
                },
              ]}
            />
            <ActionPressable
              testID="card-related-note-submit"
              accessibilityRole="button"
              accessibilityLabel="记下这条卡片笔记"
              disabled={noteDraft.trim().length === 0}
              onPress={handleSubmitNote}
              style={[
                styles.addBtn,
                {
                  backgroundColor: noteDraft.trim().length > 0 ? accent : designAlpha(palette.ink, 0.14),
                  opacity: noteDraft.trim().length > 0 ? 1 : 0.48,
                },
              ]}
            >
              <Text style={[styles.addBtnText, { color: palette.on, fontFamily: FONT.serif }]}>
                记下
              </Text>
            </ActionPressable>
          </View>
          {addedHint ? (
            <Text accessibilityRole="status" style={[styles.addedHint, { color: accent, fontFamily: FONT.serif }]}>
              {addedHint}
            </Text>
          ) : null}

          {notes.length === 0 ? (
            <Text style={[styles.emptyText, { color: palette.ink3, fontFamily: FONT.serif }]}>
              还没有挂在这张卡上的笔记
            </Text>
          ) : (
            notes.map((entry) => (
              <View
                key={entry.id}
                testID={`related-note-${entry.id}`}
                style={[styles.recordItem, { backgroundColor: itemBg, borderColor: designAlpha(accent, 0.14) }]}
              >
                {entry.quote ? (
                  <Text style={[styles.quoteText, { color: palette.ink2, fontFamily: FONT.serif }]}>
                    {entry.speakerName ? `${entry.speakerName}：` : ''}「{entry.quote}」
                  </Text>
                ) : null}
                {entry.text ? (
                  <Text style={[styles.recordBody, { color: palette.ink, fontFamily: FONT.sans }]}>
                    {entry.text}
                  </Text>
                ) : null}
                {entry.phaseTitle || entry.createdAt ? (
                  <Text style={[styles.noteMeta, { color: palette.ink3, fontFamily: FONT.sans }]}>
                    {[entry.phaseTitle, entry.createdAt].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
              </View>
            ))
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    width: '100%',
    maxWidth: 520,
    maxHeight: 380,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACE[4],
    paddingVertical: SPACE[3],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(236, 232, 222, 0.12)',
  },
  headerTextWrap: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  title: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: 0.6,
  },
  subtitle: {
    fontSize: 12,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flexGrow: 0,
  },
  scrollContent: {
    padding: SPACE[4],
    gap: SPACE[4],
  },
  section: {
    gap: SPACE[2],
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  emptyText: {
    fontSize: 13,
    paddingVertical: SPACE[1],
  },
  recordItem: {
    paddingHorizontal: SPACE[3],
    paddingVertical: SPACE[2],
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  recordMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  channelTag: {
    fontSize: 12,
    fontWeight: '600',
  },
  jumpHint: {
    fontSize: 11,
  },
  recordBody: {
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
  quickAddRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE[2],
  },
  noteInput: {
    flex: 1,
    minHeight: 38,
    paddingHorizontal: SPACE[3],
    paddingVertical: SPACE[2],
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: 14,
  },
  addBtn: {
    height: 38,
    paddingHorizontal: SPACE[4],
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  addedHint: {
    fontSize: 12,
  },
});
