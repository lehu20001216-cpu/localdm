import { useEffect } from 'react';
import { Dimensions, Keyboard, Platform } from 'react-native';
import { useSharedValue, withTiming, type SharedValue } from 'react-native-reanimated';
import { MOTION } from '../theme/tokens';
import { APP_MOTION } from '../theme/appMotion';

/**
 * 贴底键盘遮住的高度（共享值）。只认 iOS 贴底的整幅键盘，浮动/分离键盘算 0。
 * 不依赖 KeyboardAvoidingView：它只给父级加 padding，对 position:absolute 的输入栏无效。
 */
export function useKeyboardInset(): SharedValue<number> {
  const inset = useSharedValue(0);
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const sub = Keyboard.addListener('keyboardWillChangeFrame', (e) => {
      const { screenY, height, width } = e.endCoordinates;
      const screen = Dimensions.get('screen');
      const docked = Math.abs(screenY + height - screen.height) < 2 && width >= screen.width * 0.9;
      inset.value = withTiming(docked ? height : 0, {
        duration: e.duration > 0 ? e.duration : APP_MOTION.keyboardInset.duration,
        easing: MOTION.easeIos,
      });
    });
    return () => sub.remove();
  }, [inset]);
  return inset;
}
