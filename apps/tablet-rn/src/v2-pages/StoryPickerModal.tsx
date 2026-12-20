import { type ImageSource } from 'expo-image';
import React, { useId, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { toggleButtonA11y } from '../components/webAria';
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

type StorySortMode = 'default' | 'title' | 'players';

const SORT_LABELS: Record<StorySortMode, string> = {
  default: '默认排序',
  title: '按标题',
  players: '按人数',
};

const NEXT_SORT: Record<StorySortMode, StorySortMode> = {
  default: 'title',
  title: 'players',
  players: 'default',
};

/** 选剧本横向海报弹窗（对应设计稿 .dg + .pks）。 */
export function StoryPickerModal({ visible, stories, onSelectStory, onClose }: StoryPickerModalProps) {
  const { c, w, tall } = useV2();
  const titleId = useId();
  const [playerFilter, setPlayerFilter] = useState<number | null>(null);
  const [sortMode, setSortMode] = useState<StorySortMode>('default');

  useAndroidBack(65, visible, () => {
    onClose();
    return true;
  });

  const playerCounts = useMemo(() => {
    const counts = new Set<number>();
    for (const story of stories) {
      if (story.playerCount > 0) counts.add(story.playerCount);
    }
    return [...counts].sort((a, b) => a - b);
  }, [stories]);

  const filteredStories = useMemo(() => {
    const base = playerFilter === null
      ? [...stories]
      : stories.filter(story => story.playerCount === playerFilter);
    if (sortMode === 'title') {
      base.sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'));
    } else if (sortMode === 'players') {
      base.sort((a, b) => a.playerCount - b.playerCount || a.title.localeCompare(b.title, 'zh-Hans-CN'));
    }
    return base;
  }, [stories, playerFilter, sortMode]);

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

        {stories.length > 0 && (
          <View testID="story-picker-filter-bar" style={styles.filterBar}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterChips}
            >
              <V2Pressable
                testID="story-picker-filter-all"
                {...toggleButtonA11y(playerFilter === null)}
                accessibilityLabel="全部人数"
                onPress={() => setPlayerFilter(null)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: playerFilter === null ? c.acc : c.soft,
                    borderColor: playerFilter === null ? c.acc : c.hair,
                  },
                ]}
              >
                <Text style={[styles.filterChipText, { color: playerFilter === null ? c.on : c.ink2 }]}>
                  全部
                </Text>
              </V2Pressable>
              {playerCounts.map(count => {
                const active = playerFilter === count;
                return (
                  <V2Pressable
                    key={count}
                    testID={`story-picker-filter-${count}`}
                    {...toggleButtonA11y(active)}
                    accessibilityLabel={`仅看 ${count} 人剧本`}
                    onPress={() => setPlayerFilter(prev => (prev === count ? null : count))}
                    style={[
                      styles.filterChip,
                      {
                        backgroundColor: active ? c.acc : c.soft,
                        borderColor: active ? c.acc : c.hair,
                      },
                    ]}
                  >
                    <Text style={[styles.filterChipText, { color: active ? c.on : c.ink2 }]}>
                      {chineseNumber(count)}人
                    </Text>
                  </V2Pressable>
                );
              })}
            </ScrollView>
            <V2Pressable
              testID="story-picker-sort-btn"
              accessibilityRole="button"
              accessibilityLabel={`切换排序方式，当前为${SORT_LABELS[sortMode]}`}
              onPress={() => setSortMode(prev => NEXT_SORT[prev])}
              style={[styles.sortBtn, { backgroundColor: c.soft, borderColor: c.hair }]}
            >
              <Text style={[styles.filterChipText, { color: c.ink }]}>{SORT_LABELS[sortMode]}</Text>
            </V2Pressable>
          </View>
        )}

        {stories.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={{ fontFamily: SONG, fontSize: 18, color: c.ink3 }}>没有可开局的剧本</Text>
          </View>
        ) : filteredStories.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={{ fontFamily: SONG, fontSize: 18, color: c.ink3 }}>没有符合筛选条件的剧本</Text>
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.listContent}
          >
            {filteredStories.map((story, idx) => (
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
  filterBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
  },
  filterChips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    minHeight: 32,
    justifyContent: 'center',
  },
  sortBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    minHeight: 32,
    justifyContent: 'center',
    flexShrink: 0,
  },
  filterChipText: {
    fontFamily: SONG,
    fontSize: 14,
    fontWeight: '500',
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
