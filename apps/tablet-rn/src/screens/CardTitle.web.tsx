import React from 'react';
import { Text, View } from 'react-native';
import { APP_COLORS } from '../theme/appColors';
import { useTheme } from '../theme/ThemeContext';
import { alpha } from '../theme/design';

// Web 无 Skia 时保持同一行宽和进度，省略发光与闪亮。
export function CardTitle({
  name,
  size,
  width,
  progress,
}: {
  name: string;
  size: number;
  width: number;
  progress: number;
  reduced: boolean;
}) {
  const theme = useTheme();
  const line = Math.min(width, size * (Array.from(name).length * 1.14 + 0.04));
  const style = {
    width: line,
    fontSize: size,
    lineHeight: size * 1.2,
    fontFamily: 'Noto Serif SC',
    fontWeight: '200' as const,
    letterSpacing: size * 0.14,
    textAlign: 'center' as const,
  };
  return (
    <View style={{ width: line }}>
      <Text numberOfLines={1} adjustsFontSizeToFit style={[style, { color: alpha(theme.ink, 0.3) }]}>
        {name}
      </Text>
      <View style={{ position: 'absolute', overflow: 'hidden', left: 0, top: 0, width: line * progress }}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[style, { color: theme.isDark ? APP_COLORS.clueLight : APP_COLORS.clueRed }]}
        >
          {name}
        </Text>
      </View>
    </View>
  );
}
