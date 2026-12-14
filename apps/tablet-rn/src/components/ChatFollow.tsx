import { ActionPressable } from './ActionPressable';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, Text, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { friction } from '../data/friction';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';

type ChatList = {
  scrollToOffset?: (options: { offset: number; animated: boolean }) => void;
  scrollToEnd: (options: { animated: boolean }) => void;
};

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>;

// A growing footer can move the bottom by an entire screen without a user gesture.
// Only user scrolling changes intent; measurements decide where the latest sentence is.
export function useChatFollow(identity: string, streaming = false, channel: 'talk' | 'whisper' = 'talk') {
  const stream = useRef(streaming);
  stream.current = streaming;
  const lastAuto = useRef(-Infinity);
  const ref = useRef<ChatList | null>(null);
  const following = useRef(true);
  const dragging = useRef(false);
  const previous = useRef({ y: 0, content: 0, viewport: 0 });
  const content = useRef(0);
  const viewport = useRef(0);
  const [readingHistory, setReadingHistory] = useState(false);

  const follow = useCallback((next: boolean) => {
    if (following.current === next) return;
    following.current = next;
    setReadingHistory(!next);
  }, []);

  const align = useCallback(() => {
    const list = ref.current;
    if (!list || !following.current || dragging.current || viewport.current <= 0 || content.current <= 0) return;
    // FlatList.scrollToEnd estimates the last cell and ignores a footer-only list.
    // Measured height also includes keyboard space, padding and streamed text.
    if (list.scrollToOffset) {
      list.scrollToOffset({ offset: Math.max(0, content.current - viewport.current), animated: false });
    } else {
      list.scrollToEnd({ animated: false });
    }
  }, []);

  const toLatest = useCallback(() => {
    dragging.current = false;
    lastAuto.current = -Infinity;
    previous.current = { y: 0, content: 0, viewport: 0 };
    follow(true);
    align();
  }, [align, follow]);

  useEffect(() => { toLatest(); }, [identity, toLatest]);

  const listProps = useMemo(() => {
    function onScroll({ nativeEvent: e }: ScrollEvent) {
      const y = e.contentOffset.y;
      const last = previous.current;
      const distance = e.contentSize.height - e.layoutMeasurement.height - y;
      // Trackpad, wheel and momentum events may arrive without a drag start.
      // A resize or a shorter final message can also move the offset backwards.
      const sameSize = last.content === e.contentSize.height && last.viewport === e.layoutMeasurement.height;
      if (distance <= 2) {
        if (dragging.current || (sameSize && y > last.y)) follow(true);
      } else if (dragging.current || (sameSize && y < last.y)) {
        if (sameSize && y < last.y && following.current && stream.current && Date.now() - lastAuto.current <= 350) {
          friction.fight(channel);
        }
        follow(false);
      }
      last.y = y;
      last.content = e.contentSize.height;
      last.viewport = e.layoutMeasurement.height;
    }
    return {
      ref: (list: ChatList | null) => { ref.current = list; },
      onLayout: (event: LayoutChangeEvent) => {
        viewport.current = event.nativeEvent.layout.height;
        align();
      },
      onContentSizeChange: (_width: number, height: number) => {
        if (stream.current && ref.current && following.current && !dragging.current &&
            viewport.current > 0 && content.current > 0 && height > Math.max(viewport.current, content.current)) {
          lastAuto.current = Date.now();
        }
        content.current = height;
        align();
      },
      onScroll,
      onScrollBeginDrag: () => { dragging.current = true; },
      onScrollEndDrag: (event: ScrollEvent) => {
        onScroll(event);
        dragging.current = false;
      },
    };
  }, [align, follow, channel]);

  return { listProps, readingHistory, toLatest };
}

export type ChatListProps = ReturnType<typeof useChatFollow>['listProps'];

export function BackToLatest({ onPress }: { onPress: () => void }) {
  const palette = useTheme();
  return (
    <ActionPressable
      accessibilityRole="button"
      accessibilityLabel="回到最新"
      onPress={onPress}
      style={({ pressed }) => [styles.latest, { backgroundColor: pressed ? palette.ink2 : palette.ink }]}
    >
      <Text style={{ color: palette.bg, fontFamily: FONT.sans, fontSize: 14 }}>回到最新</Text>
    </ActionPressable>
  );
}

const styles = StyleSheet.create({
  latest: {
    minHeight: 48,
    paddingHorizontal: 20,
    alignSelf: 'center',
    justifyContent: 'center',
    borderRadius: 24,
  },
});
