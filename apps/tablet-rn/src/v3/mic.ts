import { createContext, useContext } from 'react';
import type { ViewProps } from 'react-native';
import { webKeyProps } from '../utils/webKeyboard';

/** 导航上那只话筒的手势。坐标是相对窗口的。 */
export interface MicHandlers {
  onDown: (x: number, y: number) => void;
  onMove: (x: number, y: number) => void;
  onUp: () => void;
  /** 手势被系统抢走 */
  onAbort: () => void;
  /** 读屏和键盘没法一直按着，点一下开始、再点一下结束 */
  onToggle: () => void;
}

/** 按住的手指不能被别的手势抢走，也不能一滑出按钮就算松手，所以不用 Pressable。 */
export function micProps(mic: MicHandlers): ViewProps {
  return {
    accessible: true, accessibilityRole: 'button', accessibilityLabel: '按住说，问主持人',
    accessibilityActions: [{ name: 'activate' }], onAccessibilityAction: mic.onToggle,
    onStartShouldSetResponder: () => true, onResponderTerminationRequest: () => false,
    onResponderGrant: e => mic.onDown(e.nativeEvent.pageX, e.nativeEvent.pageY),
    onResponderMove: e => mic.onMove(e.nativeEvent.pageX, e.nativeEvent.pageY),
    onResponderRelease: mic.onUp, onResponderTerminate: mic.onAbort,
    ...webKeyProps(e => {
      if (e.nativeEvent?.key !== 'Enter' && e.nativeEvent?.key !== ' ') return;
      e.preventDefault?.();
      if (!e.nativeEvent.repeat) mic.onToggle();
    }),
  };
}

/** 局内每一页共用的话筒。没认领角色时没有。 */
export const Mic = createContext<MicHandlers | null>(null);
export const useHoldMic = () => useContext(Mic);
