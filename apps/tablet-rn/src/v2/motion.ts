import { Easing } from 'react-native-reanimated';

const OUT = Easing.bezier(0.2, 0.8, 0.2, 1);
const DEAL = Easing.bezier(0.2, 0.85, 0.25, 1);

/** 设计稿的动效。改快慢只改这里。拆出独立模块以免仅取色/字体的组件被动加载 Reanimated/worklets。 */
export const MOTION = {
  /** 浮起入场，时长由 Rise 的 duration 给 */
  rise: { easing: OUT },
  zoomIn: { duration: 340, easing: OUT },
  zoomOut: { duration: 260, easing: OUT },
  flip: { duration: 600, easing: Easing.bezier(0.3, 0.85, 0.3, 1) },
  deal: { duration: 500, easing: DEAL },
  /** 空手牌的上下浮动 */
  float: { duration: 2600 },
  /** 没按满松手，圆环退回 */
  holdBack: { duration: 180 },
};
