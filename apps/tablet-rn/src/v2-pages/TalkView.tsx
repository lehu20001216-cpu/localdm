import React, { useId, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { APP_MOTION } from '../theme/appMotion';
import { Rise, V2Pressable } from '../v2/kit';
import { SHADOW, SONG, useV2 } from '../v2/theme';
import { ChatCore, type ChatCoreProps } from './ChatCore';
import { BackdropBlur } from './kitExtra';
import { SecretSubmissionOverlay, type SecretSubmissionProps } from './SecretSubmissionOverlay';

export interface TalkViewProps extends Omit<ChatCoreProps, 'section' | 'allowHints' | 'onOpenHints' | 'topOverlay' | 'extraOverlay' | 'privateSubtitle'> {
  /** 要提示候选话题（空数组或1项时直接触发 onRequestHint，>=2项弹出选择弹窗） */
  hintTopics?: readonly string[];
  onRequestHint: (topic?: string) => void;
  /** 私密答题面板 props，无本题时传 null */
  secret: SecretSubmissionProps | null;
  question?: React.ReactNode;
}

/** 第 1 页「对话」界面（纯展示+回调组件，不含网络/存储/真实状态）。 */
export function TalkView({ hintTopics, onRequestHint, secret, question, ...rest }: TalkViewProps) {
  const { c, w } = useV2();
  const [hintModalOpen, setHintModalOpen] = useState(false);
  const hintTitleId = useId();

  useAndroidBack(64, hintModalOpen, () => {
    setHintModalOpen(false);
    return true;
  });

  const handleOpenHints = () => {
    if (hintTopics && hintTopics.length >= 2) {
      setHintModalOpen(true);
    } else {
      onRequestHint(hintTopics?.[0]);
    }
  };

  const hintDialog = hintModalOpen && hintTopics && hintTopics.length >= 2 ? (
    <WebDialogContainer
      visible={hintModalOpen}
      onClose={() => setHintModalOpen(false)}
      labelledBy={hintTitleId}
      accessibilityLabel="哪一项卡住了？"
      accessibilityViewIsModal
      testID="talk-hint-dialog"
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: 62 }]}
    >
      <BackdropBlur opacity={0.6} blurPx={10} onPress={() => setHintModalOpen(false)} label="关闭提示选题" />
      <Rise
        from={22}
        duration={APP_MOTION.ringEnter.duration}
        style={[
          styles.dialog,
          {
            width: Math.min(460, w - 40),
            backgroundColor: c.pop,
            boxShadow: `${SHADOW.dialog}, 0 0 0 1px ${c.hair}`,
          },
        ]}
      >
        <Text id={hintTitleId} nativeID={hintTitleId} accessibilityRole="header" style={{ fontFamily: SONG, fontWeight: '600', fontSize: 27, color: c.ink, marginBottom: 14 }}>
          哪一项卡住了？
        </Text>
        <ScrollView style={{ maxHeight: 340 }}>
          {hintTopics.map((topic, idx) => (
            <V2Pressable
              key={topic}
              testID={`hint-topic-${idx}`}
              feedback="soft"
              accessibilityRole="button"
              accessibilityLabel={topic}
              onPress={() => {
                setHintModalOpen(false);
                onRequestHint(topic);
              }}
              style={[styles.topicRow, { borderTopColor: c.hair }]}
            >
              <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 20, color: c.ink }}>{topic}</Text>
            </V2Pressable>
          ))}
        </ScrollView>
      </Rise>
    </WebDialogContainer>
  ) : null;

  return (
    <ChatCore
      {...rest}
      section="talk"
      allowHints
      onOpenHints={handleOpenHints}
      topOverlay={secret && !secret.expanded ? <SecretSubmissionOverlay {...secret} /> : undefined}
      extraOverlay={
        <>
          {secret && secret.expanded ? <SecretSubmissionOverlay {...secret} /> : null}
          {question}
          {hintDialog}
        </>
      }
    />
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  dialog: {
    borderRadius: 28,
    paddingVertical: 34,
    paddingHorizontal: 40,
  },
  topicRow: {
    minHeight: 60,
    borderTopWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 10,
  },
});
