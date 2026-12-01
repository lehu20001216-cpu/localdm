import React, { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  type ScrollViewInstance,
  View,
} from 'react-native';
import { GlassSurface } from './GlassSurface';
import { useAppState } from '../data/AppStateContext';
import { useTheme } from '../theme/ThemeContext';

export function WhisperPanel({ onClose }: { onClose: () => void }) {
  const app = useAppState();
  const palette = useTheme();
  const { width } = useWindowDimensions();
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelWidth = Math.min(460, width - 32);

  useEffect(() => {
    scrollRef.current?.scrollToEnd({ animated: true });
  }, [app.whisperMessages.length]);

  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    const result = await app.whisper(text);
    setSending(false);
    if (result.ok) setDraft('');
    else setError(result.message);
  };

  return (
    <View pointerEvents="box-none" style={styles.anchor}>
      <GlassSurface borderRadius={26} style={[styles.shell, { width: panelWidth }]}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.content}
        >
          <View style={[styles.header, { borderBottomColor: palette.line }]}>
            <View style={styles.heading}>
              <Text style={[styles.title, { color: palette.ink }]}>和主持人私聊</Text>
              <Text style={[styles.subtitle, { color: palette.ink3 }]}>
                {app.myRole?.displayName ?? '当前角色'} · 仅你可见
              </Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="关闭私聊" onPress={onClose} hitSlop={10}>
              <Text style={[styles.close, { color: palette.ink3 }]}>关闭</Text>
            </Pressable>
          </View>

          <Text style={[styles.privacy, { color: palette.ink3 }]}>
            私聊回复只发到本平板，不进入公屏，也不会从电脑播音。
          </Text>

          <ScrollView
            ref={scrollRef}
            style={styles.messages}
            contentContainerStyle={styles.messageContent}
            keyboardShouldPersistTaps="handled"
          >
            {app.whisperMessages.length === 0 ? (
              <Text style={[styles.empty, { color: palette.ink3 }]}>这里是你和主持人的单独对话。</Text>
            ) : null}
            {app.whisperMessages.map((message) => {
              const isUser = message.role === 'user';
              return (
                <View key={message.sequence} style={[styles.messageRow, isUser && styles.userRow]}>
                  <Text style={[styles.meta, { color: isUser ? palette.ink3 : palette.brass }]}>
                    {isUser ? '我' : '主持人'}
                  </Text>
                  <View style={[styles.bubble, isUser ? { backgroundColor: palette.high } : { backgroundColor: palette.panel }]}>
                    <Text style={[styles.messageText, { color: palette.ink }]}>{message.text}</Text>
                  </View>
                </View>
              );
            })}
          </ScrollView>

          {error ? <Text style={[styles.error, { color: palette.warn }]}>{error}</Text> : null}

          <View style={[styles.composer, { borderTopColor: palette.line }]}>
            <TextInput
              value={draft}
              onChangeText={setDraft}
              editable={!sending}
              maxLength={300}
              placeholder={sending ? '正在等待私聊回复…' : '只对主持人说…'}
              placeholderTextColor={palette.ink3}
              returnKeyType="send"
              onSubmitEditing={() => void send()}
              style={[styles.input, { color: palette.ink, borderColor: palette.line }]}
            />
            <Pressable
              accessibilityRole="button"
              disabled={sending || draft.trim().length === 0}
              onPress={() => void send()}
              style={[styles.sendButton, { backgroundColor: palette.brass, opacity: sending || draft.trim().length === 0 ? 0.55 : 1 }]}
            >
              <Text style={[styles.sendText, { color: palette.on }]}>{sending ? '…' : '发送'}</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </GlassSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: {
    ...StyleSheet.absoluteFill,
    alignItems: 'flex-end',
    paddingRight: 16,
    paddingTop: 72,
    paddingBottom: 156,
    zIndex: 20,
  },
  shell: {
    flex: 1,
    maxHeight: 720,
    overflow: 'hidden',
  },
  content: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 15,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  heading: {
    gap: 3,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
  },
  subtitle: {
    fontSize: 12,
    letterSpacing: 0.5,
  },
  close: {
    fontSize: 13,
    padding: 6,
  },
  privacy: {
    fontSize: 12,
    lineHeight: 18,
    paddingHorizontal: 20,
    paddingTop: 11,
  },
  messages: {
    flex: 1,
    paddingHorizontal: 18,
  },
  messageContent: {
    flexGrow: 1,
    justifyContent: 'flex-end',
    gap: 12,
    paddingVertical: 16,
  },
  empty: {
    textAlign: 'center',
    fontSize: 14,
    paddingVertical: 24,
  },
  messageRow: {
    alignItems: 'flex-start',
  },
  userRow: {
    alignItems: 'flex-end',
  },
  meta: {
    fontSize: 11,
    marginBottom: 4,
  },
  bubble: {
    maxWidth: '90%',
    borderRadius: 16,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  messageText: {
    fontSize: 14,
    lineHeight: 21,
  },
  error: {
    fontSize: 12,
    paddingHorizontal: 18,
    paddingBottom: 8,
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 90,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 22,
    paddingHorizontal: 14,
    fontSize: 14,
  },
  sendButton: {
    minWidth: 56,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  sendText: {
    fontSize: 13,
    fontWeight: '700',
  },
});
