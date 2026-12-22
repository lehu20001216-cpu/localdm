import React from 'react';
import { Pressable, Text, View } from 'react-native';

/** 给自带 react-native 替身的老测试用：只留点得到、读得到的那一层，动画和图标不画。 */
type Any = Record<string, any>;
export const Tap = ({ style, disabled, children, accessibilityRole = 'button', ...rest }: Any) => (
  <Pressable {...rest} accessibilityRole={accessibilityRole} disabled={disabled} style={[style, disabled && { opacity: 0.38 }]}>{children}</Pressable>
);
export const T = ({ testID, style, children }: Any) => <Text testID={testID} style={style}>{children}</Text>;
export const Mark = T;
export const Icon = () => null;
export const IconButton = ({ icon: _icon, label, on: _on, ...rest }: Any) => <Tap {...rest} accessibilityLabel={label} />;
export const TextTap = ({ label, dim: _dim, bold: _bold, size: _size, ...rest }: Any) => <Tap accessibilityLabel={label} {...rest}><Text>{label}</Text></Tap>;
export const Button = ({ label, ...rest }: Any) => <Tap accessibilityLabel={label} {...rest}><Text>{label}</Text></Tap>;
export const Hold = ({ testID, label, disabled, onDone }: Any) => <Tap testID={testID} accessibilityLabel={label} disabled={disabled} onPress={onDone}><Text>{label}</Text></Tap>;
export const Seg = ({ items, value, onChange, testID }: Any) => (
  <View>
    {items.map(([key, text]: [string, string]) => <Tap key={key} testID={`${testID}-${key}`} accessibilityLabel={text} onPress={() => { if (key !== value) onChange(key); }}><Text>{text}</Text></Tap>)}
  </View>
);
