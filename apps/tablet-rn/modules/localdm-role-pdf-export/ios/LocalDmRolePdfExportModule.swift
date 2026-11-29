// Ported from apps/tablet/ios/Runner/RolePdfExportPlugin.swift to Expo Modules API.

import ExpoModulesCore
import UIKit

public class LocalDmRolePdfExportModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LocalDmRolePdfExport")

    AsyncFunction("exportRolePdf") { (rawName: String, base64Pages: [String], promise: Promise) in
      let pageDatas = base64Pages.compactMap { Data(base64Encoded: $0) }
      guard !pageDatas.isEmpty else {
        promise.reject("INVALID_ARGS", "缺少导出页面数据")
        return
      }
      let fileName = Self.sanitizeFileName(rawName)

      DispatchQueue.global(qos: .userInitiated).async {
        let images = pageDatas.compactMap { UIImage(data: $0) }
        guard !images.isEmpty else {
          DispatchQueue.main.async { promise.reject("DECODE_FAILED", "无法解析原稿图片") }
          return
        }

        let pdfURL = FileManager.default.temporaryDirectory.appendingPathComponent(fileName)
        try? FileManager.default.removeItem(at: pdfURL)

        let firstSize = Self.normalizedPageSize(for: images[0])
        let renderer = UIGraphicsPDFRenderer(bounds: CGRect(origin: .zero, size: firstSize))
        do {
          try renderer.writePDF(to: pdfURL) { ctx in
            for image in images {
              let pageSize = Self.normalizedPageSize(for: image)
              let bounds = CGRect(origin: .zero, size: pageSize)
              ctx.beginPage(withBounds: bounds, pageInfo: [:])
              UIColor.white.setFill()
              ctx.fill(bounds)
              image.draw(in: bounds)
            }
          }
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
