import React from 'react';
import { Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { publicHostModelLabel } from '../../../hostModelName';
import { useTheme } from '../theme/ThemeContext';
import { FONT } from '../theme/tokens';
import { TYPE_SCALE } from '../theme/design';

function modelGlyph(name: string) {
  if (name.endsWith(' Sol')) return 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5';
  if (name.endsWith(' Luna')) return 'M18 17A10 10 0 0 1 8 4a9 9 0 1 0 12 13Z';
  if (name.startsWith('Claude')) return 'M3 21 16 8m-9 9v-6l7-7a4 4 0 0 1 6 6l-7 7H7m5-4h5';
  if (name.startsWith('Gemini')) return 'M12 2Q13 11 22 12Q13 13 12 22Q11 13 2 12Q11 11 12 2Z';
  if (name.startsWith('DeepSeek')) return 'M2 8q5-4 10 0t10 0M2 13q5-4 10 0t10 0M2 18q5-4 10 0t10 0';
  if (name.startsWith('GPT')) return 'M4 5h16v12H9l-5 4zm4 4h8m-8 4h5';
  return 'M5 5h14v14H5zM9 9h6v6H9zM8 3v2m8-2v2m0 14v2m-8-2v2M3 8h2m-2 8h2m14-8h2m-2 8h2';
}

export function HostModelMark({ label }: { label: string }) {
  const palette = useTheme();
  const name = publicHostModelLabel(label);
  if (!name) return null;
  return (
    <View pointerEvents="none" style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}>
      <Svg accessibilityRole="image" accessibilityLabel="模型图标" width={16} height={16} viewBox="0 0 24 24">
        <Path stroke={palette.brass} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" fill="none" d={modelGlyph(name)} />
      </Svg>
      <Text numberOfLines={1} style={{ color: palette.ink2, fontFamily: FONT.sans, fontSize: TYPE_SCALE.meta, flexShrink: 1 }}>
        {name}
      </Text>
    </View>
  );
}
