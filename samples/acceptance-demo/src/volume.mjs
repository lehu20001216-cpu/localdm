// 演示用业务代码：音量换算，结果限制在 0 到 100。
export function clampVolume(value) {
  return Math.min(100, Math.max(0, Math.round(value)))
}
