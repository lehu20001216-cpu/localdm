import { type ImageSource } from 'expo-image';
import React, { useId } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { APP_MOTION } from '../theme/appMotion';
import { chineseNumber } from '../v2/fanLayout';
import { IconButton, Rise, V2Pressable } from '../v2/kit';
import { V2_LAYERS } from '../v2/layers';
import { SHADOW, SONG, mix, useV2 } from '../v2/theme';
import { BackdropBlur, StoryCoverArt } from './kitExtra';

export interface StoryPickerItem {
  id: string;
  title: string;
  playerCount: number;
  cover: ImageSource | null;
  paletteIndex?: number;
}

export interface StoryPickerModalProps {
  visible: boolean;
  stories: readonly StoryPickerItem[];
  onSelectStory: (storyId: string) => void;
  onClose: () => void;
}

/** 选剧本横向海报弹窗（对应设计稿 .dg + .pks）。 */
export function StoryPickerModal({ visible, stories, onSelectStory, onClose }: StoryPickerModalProps) {
  const { c, w, tall } = useV2();
  const titleId = useId();

  useAndroidBack(65, visible, () => {
    onClose();
    return true;
  });

  if (!visible) return null;

  const dialogW = Math.min(tall ? 720 : 900, w - 48);

  return (
    <WebDialogContainer
      visible={visible}
      onClose={onClose}
      labelledBy={titleId}
      accessibilityLabel="选剧本"
      testID="story-picker-modal"
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, styles.center, { zIndex: V2_LAYERS.topModal }]}
    >
      <BackdropBlur opacity={0.6} blurPx={10} onPress={onClose} label="关闭剧本列表" />
      <Rise
        from={22}
        duration={APP_MOTION.ringEnter.duration}
        style={[
          styles.dialog,
          {
            width: dialogW,
            backgroundColor: mix(c.pop, 0.97),
            boxShadow: `${SHADOW.dialog}, 0 0 0 1px ${c.hair}`,
          },
        ]}
      >
        <View style={styles.header}>
          <Text id={titleId} nativeID={titleId} accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
            选剧本
          </Text>
          <IconButton testID="story-picker-close-btn" icon="x" label="关闭剧本列表" onPress={onClose} />
        </View>

        {stories.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={{ fontFamily: SONG, fontSize: 18, color: c.ink3 }}>没有可开局的剧本</Text>
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.listContent}
          >
            {stories.map((story, idx) => (
              <V2Pressable
                key={story.id}
                testID={`story-pick-${story.id}`}
                feedback="scale"
                accessibilityRole="button"
                accessibilityLabel={`选择剧本 ${story.title}，${story.playerCount} 人`}
                onPress={() => onSelectStory(story.id)}
                style={styles.card}
              >
                <View style={styles.coverWrap}>
                  <StoryCoverArt
                    title={story.title}
                    source={story.cover}
                    paletteIndex={story.paletteIndex ?? idx}
                    titleSize={30}
                    titleTop={18}
                    titleRight={16}
                    radius={8}
                  />
                </View>
                <Text numberOfLines={1} style={[styles.storyTitle, { color: c.ink }]}>
                  {story.title}
                </Text>
                <Text style={[styles.storyMeta, { color: c.ink2 }]}>
                  {chineseNumber(story.playerCount)}人
                </Text>
              </V2Pressable>
            ))}
          </ScrollView>
        )}
      </Rise>
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialog: {
    borderRadius: 28,
    paddingVertical: 34,
    paddingHorizontal: 40,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  title: {
    fontFamily: SONG,
    fontWeight: '600',
    fontSize: 27,
  },
  emptyBox: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  listContent: {
    gap: 22,
    paddingTop: 8,
    paddingHorizontal: 4,
    paddingBottom: 4,
  },
  card: {
    width: 150,
    alignItems: 'center',
  },
  coverWrap: {
    width: 150,
    height: 220,
    borderRadius: 8,
    overflow: 'hidden',
    marginBottom: 12,
  },
  storyTitle: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 18,
    textAlign: 'center',
  },
  storyMeta: {
    fontFamily: SONG,
    fontWeight: '500',
    fontSize: 16,
    textAlign: 'center',
    marginTop: 2,
  },
});
