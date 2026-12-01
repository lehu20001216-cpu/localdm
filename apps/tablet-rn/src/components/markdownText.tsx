import React from 'react';
import { Text } from 'react-native';

/**
 * 渲染轻量 **加粗** 片段，供公开对话与私聊消息共用。
 */
export function renderMarkdownBold(text: string, baseColor: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <Text key={idx} style={{ fontWeight: '700', color: baseColor }}>
          {part.slice(2, -2)}
        </Text>
      );
    }
    return <Text key={idx}>{part}</Text>;
  });
}
