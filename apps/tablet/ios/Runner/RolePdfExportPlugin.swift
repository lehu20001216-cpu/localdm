import Flutter
import UIKit

/// 角色本导出 PDF（iPad）：
/// 接收 Dart 传来的本角色全部原稿页图片字节（按原顺序、不含笔迹、不含线索卡），
/// 使用系统 UIGraphicsPDFRenderer 按每页原图比例生成 PDF，并通过 UIActivityViewController 分享。
final class RolePdfExportPlugin: NSObject {
  static func register(with registry: FlutterPluginRegistry) {
    guard let registrar = registry.registrar(forPlugin: "RolePdfExportPlugin") else { return }
    let channel = FlutterMethodChannel(
      name: "localdm/pdf_export",
      binaryMessenger: registrar.messenger()
    )
    channel.setMethodCallHandler { call, result in
      guard call.method == "exportRolePdf" else {
        result(FlutterMethodNotImplemented)
        return
      }
      guard let args = call.arguments as? [String: Any],
            let rawName = args["fileName"] as? String,
            let pageList = args["pages"] as? [FlutterStandardTypedData],
            !pageList.isEmpty
      else {
        result(FlutterError(code: "INVALID_ARGS", message: "缺少导出页面数据", details: nil))
        return
      }

      let pageDatas = pageList.map { $0.data }
      let fileName = sanitizeFileName(rawName)

      DispatchQueue.global(qos: .userInitiated).async {
        let images = pageDatas.compactMap { UIImage(data: $0) }
        guard !images.isEmpty else {
          DispatchQueue.main.async {
            result(FlutterError(code: "DECODE_FAILED", message: "无法解析原稿图片", details: nil))
          }
          return
        }

        let pdfURL = FileManager.default.temporaryDirectory.appendingPathComponent(fileName)
        try? FileManager.default.removeItem(at: pdfURL)

        let firstSize = normalizedPageSize(for: images[0])
        let renderer = UIGraphicsPDFRenderer(bounds: CGRect(origin: .zero, size: firstSize))
        do {
          try renderer.writePDF(to: pdfURL) { ctx in
            for image in images {
              let pageSize = normalizedPageSize(for: image)
              let bounds = CGRect(origin: .zero, size: pageSize)
              ctx.beginPage(withBounds: bounds, pageInfo: [:])
              UIColor.white.setFill()
              ctx.fill(bounds)
              image.draw(in: bounds)
            }
          }
        } catch {
          DispatchQueue.main.async {
            result(FlutterError(code: "PDF_WRITE_FAILED", message: error.localizedDescription, details: nil))
          }
          return
        }

        DispatchQueue.main.async {
          guard let presenter = topViewController() else {
            result(FlutterError(code: "NO_VIEW_CONTROLLER", message: "无法弹出分享面板", details: nil))
            return
          }
          let activityVC = UIActivityViewController(activityItems: [pdfURL], applicationActivities: nil)
          if let popover = activityVC.popoverPresentationController {
            popover.sourceView = presenter.view
            popover.sourceRect = CGRect(
              x: presenter.view.bounds.midX,
              y: 64,
              width: 1,
              height: 1
            )
            popover.permittedArrowDirections = [.up]
          }
          presenter.present(activityVC, animated: true) {
            result(pdfURL.path)
          }
        }
      }
    }
  }

  /// 按图片原比例缩放至标准 PDF 宽度（最长边约 1190pt，保持清晰且文件可控）。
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
    if name.isEmpty {
      name = "角色本"
    }
    if !name.lowercased().hasSuffix(".pdf") {
      name += ".pdf"
    }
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
