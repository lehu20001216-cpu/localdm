import React from 'react';
import { Text } from 'react-native';
import { splitMentions } from '../data/mentions';

export interface MentionHighlightOption {
  readonly names: readonly string[];
  readonly color: string;
}

function renderMentionSegments(
  text: string,
  keyPrefix: string,
  mentionHighlight?: MentionHighlightOption,
  boldWeight?: '700',
  baseColor?: string,
) {
  if (!mentionHighlight || mentionHighlight.names.length === 0) {
    return (
      <Text key={keyPrefix} style={boldWeight ? { fontWeight: boldWeight, color: baseColor } : undefined}>
        {text}
      </Text>
    );
  }
  const segments = splitMentions(text, mentionHighlight.names);
  return segments.map((seg, sIdx) => {
    if (seg.isMention) {
      return (
        <Text
          key={`${keyPrefix}-m-${sIdx}`}
          style={{ color: mentionHighlight.color, fontWeight: '600' }}
        >
          {seg.text}
        </Text>
      );
    }
    return (
      <Text
        key={`${keyPrefix}-t-${sIdx}`}
        style={boldWeight ? { fontWeight: boldWeight, color: baseColor } : undefined}
      >
        {seg.text}
      </Text>
    );
  });
}

/**
 * 渲染轻量 **加粗** 片段与可选 @提及 高亮，供公开对话与私聊消息共用。
 */
export function renderMarkdownBold(
  text: string,
  baseColor: string,
  mentionHighlight?: MentionHighlightOption,
) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return renderMentionSegments(part.slice(2, -2), `b-${idx}`, mentionHighlight, '700', baseColor);
    }
    return renderMentionSegments(part, `p-${idx}`, mentionHighlight);
  });
}
