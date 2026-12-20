import AVFoundation
import ExpoModulesCore
import Foundation
import Speech

enum AppleSpeechHelper {
  static func isChineseLocaleIdentifier(_ raw: String) -> Bool {
    let lower = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      .replacingOccurrences(of: "_", with: "-")
      .lowercased()
    return lower == "zh" || lower.hasPrefix("zh-")
  }

  static func isSimplifiedChineseIdentifier(_ raw: String) -> Bool {
    guard isChineseLocaleIdentifier(raw) else { return false }
    let tokens = raw
      .replacingOccurrences(of: "_", with: "-")
      .lowercased()
      .split(separator: "-")
      .map(String.init)
    if tokens.contains("hant") || tokens.contains("tw") || tokens.contains("hk") || tokens.contains("mo") {
      return false
    }
    return true
  }

  /// 优先排列 zh-CN / zh-Hans 系，再补齐中文兜底，最后保留设备偏好中的其他中文（如繁体）。
  static func candidateLocaleIdentifiers(preferred: [String]) -> [String] {
    var simplified: [String] = []
    var otherChinese: [String] = []
    for raw in preferred {
      let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      guard isChineseLocaleIdentifier(trimmed) else { continue }
      if isSimplifiedChineseIdentifier(trimmed) {
        simplified.append(trimmed)
      } else {
        otherChinese.append(trimmed)
      }
    }

    let ordered = simplified + ["zh-CN", "zh-Hans", "zh-Hans-CN"] + otherChinese
    var seen = Set<String>()
    var result: [String] = []
    for item in ordered {
      let key = item.replacingOccurrences(of: "_", with: "-").lowercased()
      if seen.insert(key).inserted {
        result.append(item)
      }
    }
    return result
  }

  static func hasWavHeader(_ data: Data) -> Bool {
    guard data.count >= 44 else { return false }
    let header = Array(data.prefix(12))
    guard header.count >= 12 else { return false }
    return header[0] == 0x52 && header[1] == 0x49 && header[2] == 0x46 && header[3] == 0x46 &&
      header[8] == 0x57 && header[9] == 0x41 && header[10] == 0x56 && header[11] == 0x45
  }

  static func buildWavData(pcm16: Data, sampleRate: Int) -> Data? {
    if hasWavHeader(pcm16) {
      return pcm16
    }
    guard !pcm16.isEmpty, sampleRate > 0 else { return nil }
    guard pcm16.count <= Int(UInt32.max) - 36 else { return nil }

    let channels: UInt16 = 1
    let bitsPerSample: UInt16 = 16
    let byteRate = UInt32(sampleRate) * UInt32(channels) * UInt32(bitsPerSample / 8)
    let blockAlign = channels * (bitsPerSample / 8)
    let dataSize = UInt32(pcm16.count)
    let riffSize = UInt32(36) + dataSize

    var wav = Data(capacity: 44 + pcm16.count)
    wav.append(contentsOf: [0x52, 0x49, 0x46, 0x46]) // "RIFF"
    appendLittleEndian(riffSize, to: &wav)
    wav.append(contentsOf: [0x57, 0x41, 0x56, 0x45]) // "WAVE"
    wav.append(contentsOf: [0x66, 0x6D, 0x74, 0x20]) // "fmt "
    appendLittleEndian(UInt32(16), to: &wav) // PCM subchunk size
    appendLittleEndian(UInt16(1), to: &wav) // Linear PCM
    appendLittleEndian(channels, to: &wav)
    appendLittleEndian(UInt32(sampleRate), to: &wav)
    appendLittleEndian(byteRate, to: &wav)
    appendLittleEndian(blockAlign, to: &wav)
    appendLittleEndian(bitsPerSample, to: &wav)
    wav.append(contentsOf: [0x64, 0x61, 0x74, 0x61]) // "data"
    appendLittleEndian(dataSize, to: &wav)
    wav.append(pcm16)
    return wav
  }

  static func joinSegments(_ segments: [String]) -> String {
    var out = ""
    for raw in segments {
      let segment = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !segment.isEmpty else { continue }
      if let last = out.last, let first = segment.first,
         last.isASCII && (last.isLetter || last.isNumber),
         first.isASCII && (first.isLetter || first.isNumber) {
        out.append(" ")
      }
      out.append(segment)
    }
    return out
  }

  static func resolveFileURL(from rawPathOrUri: String) -> URL? {
    let trimmed = rawPathOrUri.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return nil }
    let url: URL
    if trimmed.hasPrefix("file://") {
      if let parsed = URL(string: trimmed), parsed.isFileURL {
        url = parsed
      } else {
        let stripped = String(trimmed.dropFirst("file://".count))
        url = URL(fileURLWithPath: stripped.removingPercentEncoding ?? stripped)
      }
    } else {
      url = URL(fileURLWithPath: trimmed)
    }
    guard url.isFileURL, FileManager.default.fileExists(atPath: url.path) else {
      return nil
    }
    return url
  }

  private static func appendLittleEndian<T: FixedWidthInteger>(_ value: T, to data: inout Data) {
    var le = value.littleEndian
    withUnsafeBytes(of: &le) { data.append(contentsOf: $0) }
  }
}

private final class OnceContinuation<T>: @unchecked Sendable {
  private let lock = NSLock()
  private var continuation: CheckedContinuation<T, Never>?

  init(_ continuation: CheckedContinuation<T, Never>) {
    self.continuation = continuation
  }

  func resume(returning value: T) {
    lock.lock()
    let cont = continuation
    continuation = nil
    lock.unlock()
    cont?.resume(returning: value)
  }
}

private final class SpeechTaskBox: @unchecked Sendable {
  private let lock = NSLock()
  private var task: SFSpeechRecognitionTask?
  private var cancelled = false

  func set(_ task: SFSpeechRecognitionTask) {
    lock.lock()
    self.task = task
    let shouldCancel = cancelled
    lock.unlock()
    if shouldCancel {
      task.cancel()
    }
  }

  func cancel() {
    lock.lock()
    cancelled = true
    let current = task
    lock.unlock()
    current?.cancel()
  }
}

#if compiler(>=6.2)
@available(iOS 26.0, *)
private actor AppleSpeech26Coordinator {
  static let shared = AppleSpeech26Coordinator()

  private var activeDownloads: [String: Task<Void, Error>] = [:]

  private func makeTranscriber(for locale: Locale) -> SpeechTranscriber {
    let preset = SpeechTranscriber.Preset.timeIndexedTranscriptionWithAlternatives
    return SpeechTranscriber(
      locale: locale,
      transcriptionOptions: preset.transcriptionOptions,
      reportingOptions: preset.reportingOptions.subtracting([.alternativeTranscriptions]),
      attributeOptions: preset.attributeOptions
    )
  }

  func prepare(preferredLocales: [String]) async throws -> String? {
    guard SpeechTranscriber.isAvailable else { return nil }

    let candidates = AppleSpeechHelper.candidateLocaleIdentifiers(
      preferred: preferredLocales.isEmpty ? Locale.preferredLanguages : preferredLocales
    )

    var selectedLocale: Locale?
    for identifier in candidates {
      if let matched = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: identifier)),
         AppleSpeechHelper.isChineseLocaleIdentifier(matched.identifier(.bcp47)) {
        selectedLocale = matched
        break
      }
    }

    guard let locale = selectedLocale else {
      return nil
    }

    let bcp47 = locale.identifier(.bcp47)
    let transcriber = makeTranscriber(for: locale)
    switch await AssetInventory.status(forModules: [transcriber]) {
    case .installed:
      return bcp47
    case .supported, .downloading:
      if let existing = activeDownloads[bcp47] {
        try await existing.value
      } else {
        let task = Task {
          let downloadTranscriber = self.makeTranscriber(for: locale)
          if let request = try await AssetInventory.assetInstallationRequest(supporting: [downloadTranscriber]) {
            try await request.downloadAndInstall()
          }
        }
        activeDownloads[bcp47] = task
        do {
          try await task.value
          activeDownloads.removeValue(forKey: bcp47)
        } catch {
          activeDownloads.removeValue(forKey: bcp47)
          throw error
        }
      }
      return bcp47
    case .unsupported:
      return nil
    @unknown default:
      return nil
    }
  }

  func isLocaleInstalled(_ localeIdentifier: String) async -> Bool {
    guard SpeechTranscriber.isAvailable,
          AppleSpeechHelper.isChineseLocaleIdentifier(localeIdentifier),
          let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: localeIdentifier)),
          AppleSpeechHelper.isChineseLocaleIdentifier(locale.identifier(.bcp47))
    else {
      return false
    }
    let transcriber = makeTranscriber(for: locale)
    return await AssetInventory.status(forModules: [transcriber]) == .installed
  }

  func transcribeFile(url: URL, localeIdentifier: String) async throws -> String {
    guard SpeechTranscriber.isAvailable else {
      throw NSError(domain: "LocalDmAppleSpeech", code: 1, userInfo: [
        NSLocalizedDescriptionKey: "设备不支持系统语音识别",
      ])
    }
    guard let locale = await SpeechTranscriber.supportedLocale(
      equivalentTo: Locale(identifier: localeIdentifier)
    ), AppleSpeechHelper.isChineseLocaleIdentifier(locale.identifier(.bcp47)) else {
      throw NSError(domain: "LocalDmAppleSpeech", code: 3, userInfo: [
        NSLocalizedDescriptionKey: "不支持的语音识别语言：\(localeIdentifier)",
      ])
    }

    let audioFile = try AVAudioFile(forReading: url)
    let transcriber = makeTranscriber(for: locale)
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    let collector = Task { () throws -> [String] in
      var texts: [String] = []
      for try await result in transcriber.results where result.isFinal {
        let text = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.isEmpty {
          texts.append(text)
        }
      }
      return texts
    }

    do {
      if let lastSampleTime = try await analyzer.analyzeSequence(from: audioFile) {
        try await analyzer.finalizeAndFinish(through: lastSampleTime)
      } else {
        await analyzer.cancelAndFinishNow()
      }
      let segments = try await collector.value
      return AppleSpeechHelper.joinSegments(segments)
    } catch {
      collector.cancel()
      await analyzer.cancelAndFinishNow()
      _ = try? await collector.value
      throw error
    }
  }

  func transcribeData(data: Data, sampleRate: Int, localeIdentifier: String) async throws -> String {
    guard let wavData = AppleSpeechHelper.buildWavData(pcm16: data, sampleRate: sampleRate) else {
      throw NSError(domain: "LocalDmAppleSpeech", code: 2, userInfo: [
        NSLocalizedDescriptionKey: "无效的音频数据",
      ])
    }
    let tempURL = FileManager.default.temporaryDirectory
      .appendingPathComponent("localdm-speech-\(UUID().uuidString).wav")
    defer { try? FileManager.default.removeItem(at: tempURL) }
    try wavData.write(to: tempURL, options: .atomic)
    return try await transcribeFile(url: tempURL, localeIdentifier: localeIdentifier)
  }
}
#endif

private actor LegacyOnDeviceSpeechCoordinator {
  static let shared = LegacyOnDeviceSpeechCoordinator()

  private var hasRequestedAuthorization = false

  static func isHardwareSupported() -> Bool {
    let status = SFSpeechRecognizer.authorizationStatus()
    if status == .denied || status == .restricted {
      return false
    }
    let candidates = AppleSpeechHelper.candidateLocaleIdentifiers(preferred: Locale.preferredLanguages)
    for identifier in candidates {
      if let recognizer = SFSpeechRecognizer(locale: Locale(identifier: identifier)),
         recognizer.supportsOnDeviceRecognition {
        return true
      }
    }
    return false
  }

  private func ensureAuthorization() async -> Bool {
    let status = SFSpeechRecognizer.authorizationStatus()
    switch status {
    case .authorized:
      return true
    case .denied, .restricted:
      return false
    case .notDetermined:
      if hasRequestedAuthorization {
        return false
      }
      hasRequestedAuthorization = true
      let grantedStatus: SFSpeechRecognizerAuthorizationStatus = await withCheckedContinuation { continuation in
        let box = OnceContinuation(continuation)
        SFSpeechRecognizer.requestAuthorization { nextStatus in
          box.resume(returning: nextStatus)
        }
      }
      return grantedStatus == .authorized
    @unknown default:
      return false
    }
  }

  func prepare(preferredLocales: [String]) async -> String? {
    guard await ensureAuthorization() else {
      return nil
    }
    let candidates = AppleSpeechHelper.candidateLocaleIdentifiers(
      preferred: preferredLocales.isEmpty ? Locale.preferredLanguages : preferredLocales
    )
    for identifier in candidates {
      if let recognizer = SFSpeechRecognizer(locale: Locale(identifier: identifier)),
         recognizer.isAvailable,
         recognizer.supportsOnDeviceRecognition {
        return identifier
      }
    }
    return nil
  }

  func transcribeFile(url: URL, localeIdentifier: String) async -> String? {
    guard SFSpeechRecognizer.authorizationStatus() == .authorized,
          AppleSpeechHelper.isChineseLocaleIdentifier(localeIdentifier),
          let recognizer = SFSpeechRecognizer(locale: Locale(identifier: localeIdentifier)),
          recognizer.isAvailable,
          recognizer.supportsOnDeviceRecognition
    else {
      return nil
    }

    let request = SFSpeechURLRecognitionRequest(url: url)
    request.requiresOnDeviceRecognition = true
    request.shouldReportPartialResults = false
    request.addsPunctuation = true

    return await withCheckedContinuation { continuation in
      let box = OnceContinuation<String?>(continuation)
      let taskBox = SpeechTaskBox()
      let timeoutWork = DispatchWorkItem {
        taskBox.cancel()
        box.resume(returning: nil)
      }
      let timeoutSeconds: TimeInterval = 45.0
      DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + timeoutSeconds, execute: timeoutWork)

      let task = recognizer.recognitionTask(with: request) { result, error in
        if error != nil {
          timeoutWork.cancel()
          taskBox.cancel()
          box.resume(returning: nil)
          return
        }
        if let result, result.isFinal {
          timeoutWork.cancel()
          let cleaned = result.bestTranscription.formattedString
            .trimmingCharacters(in: .whitespacesAndNewlines)
          box.resume(returning: cleaned.isEmpty ? nil : cleaned)
        }
      }
      taskBox.set(task)
    }
  }

  func transcribeData(data: Data, sampleRate: Int, localeIdentifier: String) async -> String? {
    guard let wavData = AppleSpeechHelper.buildWavData(pcm16: data, sampleRate: sampleRate) else {
      return nil
    }
    let tempURL = FileManager.default.temporaryDirectory
      .appendingPathComponent("localdm-legacy-speech-\(UUID().uuidString).wav")
    defer { try? FileManager.default.removeItem(at: tempURL) }
    do {
      try wavData.write(to: tempURL, options: .atomic)
    } catch {
      return nil
    }
    return await transcribeFile(url: tempURL, localeIdentifier: localeIdentifier)
  }
}

public class LocalDmAppleSpeechModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LocalDmAppleSpeech")

    AsyncFunction("isAvailable") { (promise: Promise) in
      #if compiler(>=6.2)
      if #available(iOS 26.0, *), SpeechTranscriber.isAvailable {
        promise.resolve(true)
        return
      }
      #endif
      promise.resolve(LegacyOnDeviceSpeechCoordinator.isHardwareSupported())
    }

    AsyncFunction("prepare") { (locales: [String]?, promise: Promise) in
      let preferred = locales ?? []
      Task {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), SpeechTranscriber.isAvailable {
          if let selected = try? await AppleSpeech26Coordinator.shared.prepare(preferredLocales: preferred),
             !selected.isEmpty {
            promise.resolve(selected)
            return
          }
        }
        #endif
        let legacyLocale = await LegacyOnDeviceSpeechCoordinator.shared.prepare(preferredLocales: preferred)
        promise.resolve(legacyLocale)
      }
    }

    AsyncFunction("transcribeFile") { (fileUri: String, locale: String, promise: Promise) in
      let trimmedLocale = locale.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !trimmedLocale.isEmpty, let fileURL = AppleSpeechHelper.resolveFileURL(from: fileUri) else {
        promise.resolve(nil)
        return
      }
      Task {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *),
           await AppleSpeech26Coordinator.shared.isLocaleInstalled(trimmedLocale) {
          if let raw = try? await AppleSpeech26Coordinator.shared.transcribeFile(
            url: fileURL,
            localeIdentifier: trimmedLocale
          ) {
            let cleaned = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if !cleaned.isEmpty {
              promise.resolve(cleaned)
              return
            }
          }
        }
        #endif
        let legacyResult = await LegacyOnDeviceSpeechCoordinator.shared.transcribeFile(
          url: fileURL,
          localeIdentifier: trimmedLocale
        )
        promise.resolve(legacyResult)
      }
    }

    AsyncFunction("transcribeBase64") { (base64Audio: String, sampleRate: Int, locale: String, promise: Promise) in
      let trimmedLocale = locale.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !trimmedLocale.isEmpty,
            let rawData = Data(base64Encoded: base64Audio),
            !rawData.isEmpty
      else {
        promise.resolve(nil)
        return
      }
      let safeSampleRate = sampleRate > 0 ? sampleRate : 16000
      Task {
        #if compiler(>=6.2)
        if #available(iOS 26.0, *),
           await AppleSpeech26Coordinator.shared.isLocaleInstalled(trimmedLocale) {
          if let raw = try? await AppleSpeech26Coordinator.shared.transcribeData(
            data: rawData,
            sampleRate: safeSampleRate,
            localeIdentifier: trimmedLocale
          ) {
            let cleaned = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if !cleaned.isEmpty {
              promise.resolve(cleaned)
              return
            }
          }
        }
        #endif
        let legacyResult = await LegacyOnDeviceSpeechCoordinator.shared.transcribeData(
          data: rawData,
          sampleRate: safeSampleRate,
          localeIdentifier: trimmedLocale
        )
        promise.resolve(legacyResult)
      }
    }
  }
}
