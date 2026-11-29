import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';
import { AppIcon } from './AppIcon';

/** 抽屉里的「笔记」内容：按当前页记一条文字笔记，支持删掉历史记录。 */
export function NotebookPanel() {
  const app = useAppState();
  const palette = useTheme();

  const currentPage = app.section === 'manual' ? app.handbookPage : app.page;

  const saveNote = () => {
    const trimmed = app.readerNotes.draftText.trim();
    if (!trimmed) return;
    if (!app.readerNotes.isBound) {
      void app.bindReaderNotes().then(() => {
        app.readerNotes.addText(trimmed, currentPage);
        app.readerNotes.setDraftText('');
      });
    } else {
      app.readerNotes.addText(trimmed, currentPage);
      app.readerNotes.setDraftText('');
    }
  };

  return (
    <View style={styles.inner}>
          <View
            style={[
              styles.fieldBox,
              { borderColor: palette.brass, backgroundColor: palette.glow },
            ]}
          >
            <TextInput
              value={app.readerNotes.draftText}
              onChangeText={(text) => app.readerNotes.setDraftText(text)}
              multiline
              placeholder={`在第 ${currentPage} 页记一条…`}
              placeholderTextColor={palette.ink3}
              style={[styles.input, { color: palette.ink }]}
            />
            <View style={styles.fieldActions}>
              <Pressable
                onPress={saveNote}
                disabled={app.readerNotes.draftText.trim().length === 0}
                style={[
                  styles.saveBtn,
                  {
                    backgroundColor: app.readerNotes.draftText.trim().length > 0 ? palette.brass : palette.high,
                  },
                ]}
              >
                <Text
                  style={{
                    color: app.readerNotes.draftText.trim().length > 0 ? palette.on : palette.ink3,
                    fontSize: 13,
                    fontWeight: '600',
                  }}
                >
                  记下
                </Text>
              </Pressable>
            </View>
          </View>

          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {app.readerNotes.entries.length === 0 ? (
              <Text style={[styles.empty, { color: palette.ink3 }]}>
                还没有笔记。阅读时随时把疑点记在这里。
              </Text>
            ) : (
              app.readerNotes.entries.map((entry) => (
                <View
                  key={entry.id}
                  style={[
                    styles.noteCard,
                    { backgroundColor: palette.glow, borderColor: palette.line },
                  ]}
                >
                  <View style={styles.noteTop}>
                    <Text style={[styles.notePage, { color: palette.ink3 }]}>
                      第 {entry.page} 页
                    </Text>
                    <Pressable onPress={() => app.readerNotes.removeEntry(entry.id)}>
                      <AppIcon name="trash" size={14} color={palette.ink3} />
                    </Pressable>
                  </View>
                  {entry.quote ? (
                    <Text style={[styles.noteQuote, { color: palette.ink2 }]}>
                      {entry.quote}
                    </Text>
                  ) : null}
                  {entry.text ? (
                    <Text style={[styles.noteText, { color: palette.ink }]}>
                      {entry.text}
                    </Text>
                  ) : null}
                </View>
              ))
            )}
          </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  inner: {
    flex: 1,
  },
  fieldBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    minHeight: 108,
    marginBottom: 14,
  },
  input: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    minHeight: 62,
    textAlignVertical: 'top',
  },
  fieldActions: {
    alignItems: 'flex-end',
    marginTop: 6,
  },
  saveBtn: {
    height: 30,
    paddingHorizontal: 14,
    borderRadius: 15,
    justifyContent: 'center',
  },
  list: {
    flex: 1,
  },
  listContent: {
    gap: 10,
    paddingBottom: 20,
  },
  empty: {
    textAlign: 'center',
    fontSize: 13,
    marginTop: 32,
  },
  noteCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
  },
  noteTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  notePage: {
    fontSize: 12,
  },
  noteQuote: {
    fontSize: 13,
    fontStyle: 'italic',
    marginBottom: 4,
  },
  noteText: {
    fontSize: 14,
    lineHeight: 21,
  },
});
