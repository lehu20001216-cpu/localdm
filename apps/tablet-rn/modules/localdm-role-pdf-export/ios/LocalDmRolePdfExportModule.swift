// Ported from apps/tablet/ios/Runner/RolePdfExportPlugin.swift to Expo Modules API.

import ExpoModulesCore
import UIKit

public class LocalDmRolePdfExportModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LocalDmRolePdfExport")

    // 新 JS 只准备文件；身份最后一次校验通过后才由 JS 调起分享。
    AsyncFunction("prepareRolePdf") { (rawName: String, base64Pages: [String], promise: Promise) in
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          let url = try Self.preparePDF(rawName, base64Pages)
          DispatchQueue.main.async { promise.resolve(url.absoluteString) }
        } catch {
          DispatchQueue.main.async { promise.reject("PDF_WRITE_FAILED", error.localizedDescription) }
        }
      }
    }

    AsyncFunction("exportRolePdf") { (rawName: String, base64Pages: [String], promise: Promise) in
      DispatchQueue.global(qos: .userInitiated).async {
        let pdfURL: URL
        do {
          pdfURL = try Self.preparePDF(rawName, base64Pages)
        } catch {
          DispatchQueue.main.async { promise.reject("PDF_WRITE_FAILED", error.localizedDescription) }
          return
        }

        DispatchQueue.main.async {
          guard let presenter = Self.topViewController() else {
            promise.reject("NO_VIEW_CONTROLLER", "无法弹出分享面板")
            return
          }
          let activityVC = UIActivityViewController(activityItems: [pdfURL], applicationActivities: nil)
          if let popover = activityVC.popoverPresentationController {
            popover.sourceView = presenter.view
            popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: 64, width: 1, height: 1)
            popover.permittedArrowDirections = [.up]
          }
          presenter.present(activityVC, animated: true) {
            promise.resolve(pdfURL.path)
          }
        }
      }
    }
  }

  private static func preparePDF(_ rawName: String, _ base64Pages: [String]) throws -> URL {
    let images = base64Pages.compactMap { value -> UIImage? in
      guard let data = Data(base64Encoded: value) else { return nil }
      return UIImage(data: data)
    }
    // 禁止 compactMap 静默丢页后发布不完整 PDF。
    guard !images.isEmpty, images.count == base64Pages.count else {
      throw NSError(domain: "LocalDmRolePdfExport", code: 1, userInfo: [NSLocalizedDescriptionKey: "原稿图片不完整或无法解析"])
    }
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let pdfURL = directory.appendingPathComponent(Self.sanitizeFileName(rawName))
    let renderer = UIGraphicsPDFRenderer(bounds: CGRect(origin: .zero, size: Self.normalizedPageSize(for: images[0])))
    do {
      try renderer.writePDF(to: pdfURL) { ctx in
        for image in images {
          let bounds = CGRect(origin: .zero, size: Self.normalizedPageSize(for: image))
          ctx.beginPage(withBounds: bounds, pageInfo: [:])
          UIColor.white.setFill()
          ctx.fill(bounds)
          image.draw(in: bounds)
        }
      }
      return pdfURL
    } catch {
      try? FileManager.default.removeItem(at: directory)
      throw error
    }
  }

  private static func normalizedPageSize(for image: UIImage) -> CGSize {
    let w = max(image.size.width * image.scale, 1)
    let h = max(image.size.height * image.scale, 1)
    let targetWidth: CGFloat = 595.2
    let scale = targetWidth / w
    return CGSize(width: targetWidth, height: max(1, h * scale))
  }

  private static func sanitizeFileName(_ raw: String) -> String {
    let invalid = CharacterSet(charactersIn: "/\\:?%*|\"<>")
    let cleaned = raw.unicodeScalars.map { invalid.contains($0) ? "_" : Character($0) }
    var name = String(cleaned).trimmingCharacters(in: .whitespacesAndNewlines)
    if name.isEmpty { name = "角色本" }
    if !name.lowercased().hasSuffix(".pdf") { name += ".pdf" }
    return name
  }

  private static func topViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let window = scenes.flatMap { $0.windows }.first(where: { $0.isKeyWindow })
      ?? scenes.flatMap { $0.windows }.first
    var current = window?.rootViewController
    while let presented = current?.presentedViewController {
      current = presented
    }
    return current
  }
}
