# iOS 26+ 端侧语音识别参考方案（归档自 `t3/ios-device-speech-transcription`）

> 状态：**参考存档（未编译、未真机验证）**。原分支 `9a6315e`（2026-11-28）面向已退居备用的 Flutter 端；主力平板端已切换为 Expo / React Native（`apps/tablet-rn`），清理分支前将核心接口与策略抽留于此，供后续在 RN 端实现 Expo Native Module 时参考。

## 核心思路
1. **端侧优先 + 自动回落**：在 iOS 26+ 设备上优先用系统 `SpeechAnalyzer` / `SpeechTranscriber` 离线转写 PCM16k 录音；若系统版本不足、权限拒绝、模型未就绪或转写为空，则无感回落到现有的电脑端 `POST /tablet/say/audio`（本地 `DictationRecognizer`）。
2. **原生桥接三方法契约**（原通道 `localdm/apple_speech`）：
   - `isAvailable() -> bool`：检查系统版本是否支持 `SpeechAnalyzer` / `SpeechTranscriber`。
   - `prepare(locales: string[]) -> string?`：按优先级筛选中文 Locale 并触发/校验端侧语音资产就绪，返回最终命中的 Locale 标识。
   - `transcribe(bytes: Uint8List, sampleRate: int, locale: string) -> string?`：接收 16kHz 单声道 PCM16 原始字节，封装 44 字节 RIFF/WAV 头后送入端侧转写，将分段结果按中英文空格规则拼接返回。

## 关键实现细节
- **中文 Locale 优先级**：优先设备偏好中的简体中文（排除 `hant`/`tw`/`hk`/`mo`），依次补齐 `zh-CN`、`zh-Hans`、`zh-Hans-CN`，最后保留其余中文变体并去重。
- **PCM16 → WAV 封装**：标准 44 字节小端头（`RIFF` / `WAVE` / `fmt ` Linear PCM 1ch 16-bit / `data`），供 `AVAudioFile` / `SpeechAnalyzer` 直接读取。
- **Info.plist 权限**：需同时声明 `NSSpeechRecognitionUsageDescription` 与 `NSMicrophoneUsageDescription`；若后续在 RN 端接入，需通过 Expo Config Plugin 注入并做真机实测。
