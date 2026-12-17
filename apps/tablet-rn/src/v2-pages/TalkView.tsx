import React, { useEffect, useId, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import type { HintTopicState } from '../data/models';
import { APP_MOTION } from '../theme/appMotion';
import { FONT } from '../theme/fonts';
import { Rise, V2Pressable } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SHADOW, SONG, useV2 } from '../v2/theme';
import { ChatCore, type ChatCoreProps } from './ChatCore';
import { BackdropBlur } from './kitExtra';
import { SecretSubmissionOverlay, type SecretSubmissionProps } from './SecretSubmissionOverlay';

export interface TalkViewProps extends Omit<ChatCoreProps, 'section' | 'allowHints' | 'onOpenHints' | 'topOverlay' | 'extraOverlay' | 'privateSubtitle'> {
  /** 要提示候选话题（兼容旧后端：无 hintTopicStates 时回退使用） */
  hintTopics?: readonly string[];
  /** 结构化渐进提示议题状态（含档位与耗尽标记，不含剧透字段） */
  hintTopicStates?: readonly HintTopicState[];
  onRequestHint: (topic?: string) => void;
  /** 私密答题面板 props，无本题时传 null */
  secret: SecretSubmissionProps | null;
  question?: React.ReactNode;
}

/** 第 1 页「对话」界面（纯展示+回调组件，不含网络/存储/真实状态）。 */
export function TalkView({ hintTopics, hintTopicStates, onRequestHint, secret, question, ...rest }: TalkViewProps) {
  const { c, w } = useV2();
  const [hintModalOpen, setHintModalOpen] = useState(false);
  const hintTitleId = useId();

  const effectiveTopics = useMemo<readonly HintTopicState[]>(() => {
    if (hintTopicStates && hintTopicStates.length > 0) return hintTopicStates;
    if (hintTopics && hintTopics.length > 0) {
      return hintTopics.map(topicLabel => ({
        topicLabel,
        hintLevelGiven: 0,
        maxHintLevel: 3,
        isExhausted: false,
        isSolved: false,
      }));
    }
    return [];
  }, [hintTopicStates, hintTopics]);

  const shouldOpenDialog =
    effectiveTopics.length >= 2 ||
    (effectiveTopics.length === 1 &&
      (effectiveTopics[0]!.hintLevelGiven > 0 || effectiveTopics[0]!.isExhausted || effectiveTopics[0]!.isSolved));

  useEffect(() => {
    if (hintModalOpen && !shouldOpenDialog) {
      setHintModalOpen(false);
    }
  }, [hintModalOpen, shouldOpenDialog]);

  useAndroidBack(64, hintModalOpen, () => {
    setHintModalOpen(false);
    return true;
  });

  const handleOpenHints = () => {
    if (shouldOpenDialog) {
      setHintModalOpen(true);
    } else if (effectiveTopics.length === 1) {
      onRequestHint(effectiveTopics[0]!.topicLabel);
    } else {
      onRequestHint(undefined);
    }
  };

  const hintDialog = hintModalOpen && shouldOpenDialog ? (
    <WebDialogContainer
      visible={hintModalOpen}
      onClose={() => setHintModalOpen(false)}
      labelledBy={hintTitleId}
      accessibilityLabel="哪一项卡住了？"
      accessibilityViewIsModal
      testID="talk-hint-dialog"
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: V2_LAYERS.modal }]}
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
          {effectiveTopics.map((topic, idx) => {
            const disabled = topic.isExhausted || topic.isSolved;
            const dotCount = Math.max(1, Math.min(3, topic.maxHintLevel));
            const filledCount = Math.max(0, Math.min(dotCount, topic.hintLevelGiven));
            const statusText = topic.isSolved ? '已解' : topic.isExhausted ? '已用完' : null;
            return (
              <V2Pressable
                key={topic.topicLabel}
                testID={`hint-topic-${idx}`}
                feedback="soft"
                disabled={disabled}
                accessibilityRole="button"
                accessibilityLabel={
                  statusText
                    ? `${topic.topicLabel}，已给 ${filledCount}/${dotCount} 档，${statusText}`
                    : `${topic.topicLabel}，已给 ${filledCount}/${dotCount} 档`
                }
                accessibilityState={{ disabled }}
                onPress={() => {
                  if (disabled) return;
                  setHintModalOpen(false);
                  onRequestHint(topic.topicLabel);
                }}
                style={[styles.topicRow, { borderTopColor: c.hair }, disabled && styles.topicRowDisabled]}
              >
                <Text
                  numberOfLines={1}
                  style={{ fontFamily: SONG, fontWeight: '500', fontSize: 20, color: disabled ? c.ink3 : c.ink, flex: 1 }}
                >
                  {topic.topicLabel}
                </Text>
                <View style={styles.topicMeta}>
                  {statusText ? (
                    <Text
                      testID={`hint-topic-status-${idx}`}
                      style={{ fontFamily: FONT.sans, fontSize: 13, color: c.ink3 }}
                    >
                      {statusText}
                    </Text>
                  ) : null}
                  <View
                    testID={`hint-topic-dots-${idx}`}
                    accessibilityLabel={`提示档位 ${filledCount}/${dotCount}`}
                    style={styles.dotsRow}
                  >
                    {Array.from({ length: dotCount }, (_, dotIdx) => {
                      const filled = dotIdx < filledCount;
                      return (
                        <View
                          key={dotIdx}
                          testID={`hint-topic-${idx}-dot-${dotIdx}-${filled ? 'filled' : 'open'}`}
                          style={[
                            styles.dot,
                            filled
                              ? { backgroundColor: disabled ? c.ink3 : c.acc, borderColor: disabled ? c.ink3 : c.acc }
                              : { backgroundColor: 'transparent', borderColor: c.ink3 },
                          ]}
                        />
                      );
                    })}
                  </View>
                </View>
              </V2Pressable>
            );
          })}
        </ScrollView>
      </Rise>
    </WebDialogContainer>
  ) : null;

  return (
    <ChatCore
      {...rest}
      section="talk"
      allowHints={effectiveTopics.length > 0}
      hintDisabled={rest.hintDisabled || rest.hostBusy}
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
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
  },
  topicRowDisabled: {
    opacity: 0.55,
  },
  topicMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    borderWidth: 1.2,
  },
});
