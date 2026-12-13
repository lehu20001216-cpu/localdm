/**
 * 应用自有微反馈时长。
 *
 * 规则：这里不允许出现自定义毫秒数与曲线。设计稿没有给微反馈单独定义参数，
 * 所以每条只能**复用** `designSpec.generated.ts` 里语义最接近的一项：
 *   按下/回弹 → press 类，收尾/淡入淡出 → settle 类，
 *   位移进出 → spring / inOut 类，环境循环 → ambientDrift 类。
 *
 * 「批准例外」段（第五轮总设计师裁决）：第四轮「只准复用 spec 值」把 7 条改得失真
 * （键盘避让 250→200、顶栏滑入 650→900、翻书倾斜 1200→900、数字呼吸 2200→900、
 * 等待页三环 1.3–4s→18–26s），本轮按原值恢复，并逐条写明为什么设计稿不该管它。
 * `noHandMotion.test.ts` 只放行这一段里的具名键，段外出现数字字面量仍然失败。
 */
import { Easing } from 'react-native-reanimated';
import { easing, timing } from './designEasing';

export const APP_MOTION = {
  /** 按压下沉（原按下回弹的按下半程）。 */
  pressDown: timing('common.pressScale'),
  /** 按压回弹。 */
  pressUp: timing('common.pressScale'),
  /** 长按/抖动类回弹。 */
  bumpRelease: timing('common.pressScale'),
  /** 弹簧式过冲。 */
  viewOvershoot: timing('common.spring380'),

  /** 收尾、淡入淡出的通用节奏。 */
  fadeQuick: timing('common.settle200'),
  dragSettle: timing('common.settle200'),
  revealSettle: timing('common.settle200'),
  progressSettle: timing('common.settle320'),
  drawerSettle: timing('common.settle320'),
  viewSettle: timing('common.settle320'),
  chromeFade: timing('common.settle350'),
  sheetShift: timing('common.settle400'),
  flipSettle: timing('common.settle450'),
  sheetFadeOut: timing('common.settle480'),
  ringEnter: timing('common.settle500'),
  bookSettle: timing('common.settle700'),
  afterRevealFade: timing('common.settle850'),
  windSnap: timing('common.snap1300'),
  sweepSettle: timing('common.settle1200'),
  barFill: timing('common.settle1200'),

  /** 位移/过渡的进出节奏。 */
  tiltSmall: timing('common.inOut300'),
  tiltMid: timing('common.inOut300'),
  tiltLarge: timing('common.inOut300'),
  inOutQuick: timing('common.inOut300'),
  cardIn: timing('common.inOut300'),
  roleCardFade: timing('common.inOut300'),
  connectSlow: timing('common.inOut900'),
  pulseSlow: timing('common.inOut900'),

  /** 交错步进（卡片翻面等）。 */
  stagger: timing('common.fadeFast'),
  /** 淡出前的等待。 */
  preFadeWait: timing('common.fadeFast'),
  /** 消息外飞。 */
  messageFly: timing('t7s1.flyMove'),

  // BEGIN APPROVED-EXCEPTIONS
  // 批准例外（第五轮总设计师裁决：恢复第四轮被「只准复用 spec 值」改失真的原值）。
  /** 键盘避让的兜底时长。依据：键盘避让是系统事件，优先跟随 `keyboardWillChangeFrame` 给的 e.duration，设计稿没有键盘。 */
  keyboardInset: { duration: 250, easing: easing('common.settle200') },
  /** 顶栏/外壳横向滑入。依据：这是应用自有的导航层位移，设计稿的 chrome 是静态终态，没有这条过渡。 */
  chromeSlide: { duration: 650, easing: easing('common.inOut300') },
  /** 翻书页倾斜（长程 3D 倾斜）。依据：设计稿的翻页是 2D 页片位移，tilt 属应用为原生 3D 加的慢速跟随。 */
  bookTiltSlow: { duration: 1200, easing: easing('common.inOut300') },
  /** 封印数字呼吸。依据：设计稿的封印数字是静态终态，呼吸是应用自加的环境感。 */
  numeralBreath: { duration: 2200, easing: easing('common.inOut300') },
  /** 等待页三环外扩：最短一圈。依据：设计稿没有等待页场景，三环刻意错开拍频，取原值。 */
  ambientRingFast: { duration: 1330, easing: easing('common.ambientDrift1') },
  /** 等待页三环：中档错拍延迟。依据：同上。 */
  ambientRingMid: { duration: 2660, easing: easing('common.ambientDrift2') },
  /** 等待页三环：最长错拍延迟。依据：同上。 */
  ambientRingSlow: { duration: 4000, easing: easing('common.ambientDrift3') },
  /** 依据：用户 2026-12-12 批准的线索页设计稿。原位飞出及收回。 */
  clueFlight: {duration: 340, easing: Easing.bezier(.2, .8, .2, 1)},
  /** 依据：用户 2026-12-12 批准的线索页设计稿。组名渐进与全亮。 */
  clueFill: {duration: 1300, easing: Easing.bezier(.3, .6, .2, 1)},
  clueFlash: {duration: 900, easing: easing('common.inOut300')},
  /** 依据：用户 2026-12-12 批准的线索页设计稿。接手指速度；静止回中与低通滤波。 */
  clueDeck: {stiffness: 95, damping: 19, mass: 1},
  clueTilt: {follow: .12, center: .008, maxX: 7, maxY: 4.5},
  /** 依据：用户 2026-12-12 批准的线索页设计稿。保留原单面卡限时翻看。 */
  cluePeek: {hold: 420, reveal: 1500, tap: 260},
  /** 依据：用户批准的入座设计。按住未满松手时灌光回退时长。 */
  seatHoldCancel: {duration: 180},
  /** 依据：用户批准的入座设计。认领确认与全桌齐席的闪光时长。 */
  seatConfirmFlash: {duration: 900},
  /** 依据：用户批准的入座设计。认领请求结束后的进度复位时长。 */
  seatClaimReset: {duration: 175},
  // END APPROVED-EXCEPTIONS
} as const;

export type AppMotionKey = keyof typeof APP_MOTION;
