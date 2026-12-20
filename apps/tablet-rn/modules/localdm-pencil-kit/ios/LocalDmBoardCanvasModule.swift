import ExpoModulesCore
import Foundation
import PencilKit
import UIKit

// MARK: - Bridged Undo Manager (Unified Custom Command Stack)

final class LocalDmBoardBridgedUndoManager: UndoManager {
  var onUndoRequested: (() -> Void)?
  var onRedoRequested: (() -> Void)?

  private var externalCanUndo = false
  private var externalCanRedo = false

  override var canUndo: Bool { externalCanUndo }
  override var canRedo: Bool { externalCanRedo }

  override func undo() {
    onUndoRequested?()
  }

  override func undoNestedGroup() {
    onUndoRequested?()
  }

  override func redo() {
    onRedoRequested?()
  }

  func syncExternalState(canUndo: Bool, canRedo: Bool) {
    externalCanUndo = canUndo
    externalCanRedo = canRedo
  }
}

// MARK: - Point-Array Stroke Codec (Cross-Platform PKStrokePath / PKStrokePoint)

struct LocalDmBoardColorDTO: Codable {
  let r: Double
  let g: Double
  let b: Double
  let a: Double
}

struct LocalDmBoardStrokePointDTO: Codable {
  let x: Double
  let y: Double
  let timeOffset: Double
  let width: Double
  let height: Double
  let opacity: Double
  let force: Double
  let azimuth: Double
  let altitude: Double
}

struct LocalDmBoardStrokeDTO: Codable {
  let id: String
  let inkType: String
  let color: LocalDmBoardColorDTO
  let points: [LocalDmBoardStrokePointDTO]
  let boundEntryId: String?
  let authorRoleId: String?
}

struct LocalDmBoardStrokeDocumentDTO: Codable {
  let version: Int
  let strokes: [LocalDmBoardStrokeDTO]
}

struct LocalDmBoardElementDTO: Codable {
  let id: String
  let kind: String // "sticker" | "text" | "card"
  let x: Double
  let y: Double
  let width: Double
  let height: Double
  let text: String?
  let imageDataUri: String?
  let imageHeaders: [String: String]?
  let sourceLabel: String?
  let dimmed: Bool?
  let canDelete: Bool?
  let recalled: Bool?
  let showBack: Bool?
  let authorLabel: String?
}

enum LocalDmBoardStrokeCodec {
  private static func encodeInkType(_ inkType: PKInk.InkType) -> String {
    switch inkType {
    case .pen: return "pen"
    case .pencil: return "pencil"
    case .marker: return "marker"
    default: return inkType.rawValue
    }
  }

  private static func decodeInkType(_ raw: String) -> PKInk.InkType {
    switch raw {
    case "pen": return .pen
    case "pencil": return .pencil
    case "marker": return .marker
    default:
      if #available(iOS 17.0, *) {
        return PKInk.InkType(rawValue: raw) ?? .pen
      }
      return .pen
    }
  }

  private static func encodeColor(_ uiColor: UIColor) -> LocalDmBoardColorDTO {
    var r: CGFloat = 0.95
    var g: CGFloat = 0.94
    var b: CGFloat = 0.90
    var a: CGFloat = 1
    if !uiColor.getRed(&r, green: &g, blue: &b, alpha: &a) {
      var white: CGFloat = 0.95
      if uiColor.getWhite(&white, alpha: &a) {
        r = white; g = white; b = white
      }
    }
    return LocalDmBoardColorDTO(r: Double(r), g: Double(g), b: Double(b), a: Double(a))
  }

  static func exportDrawing(_ drawing: PKDrawing) -> (json: String, strokeCount: Int, pointCount: Int) {
    var totalPoints = 0
    var strokeDTOs: [LocalDmBoardStrokeDTO] = []
    strokeDTOs.reserveCapacity(drawing.strokes.count)
    for (idx, stroke) in drawing.strokes.enumerated() {
      let t = stroke.transform
      let isIdentity = t.isIdentity
      let scaleX = isIdentity ? 1.0 : max(0.001, hypot(t.a, t.b))
      let scaleY = isIdentity ? 1.0 : max(0.001, hypot(t.c, t.d))
      var pts: [LocalDmBoardStrokePointDTO] = []
      pts.reserveCapacity(stroke.path.count)
      for pt in stroke.path {
        let loc = isIdentity ? pt.location : pt.location.applying(t)
        pts.append(
          LocalDmBoardStrokePointDTO(
            x: Double(loc.x),
            y: Double(loc.y),
            timeOffset: pt.timeOffset,
            width: Double(pt.size.width * scaleX),
            height: Double(pt.size.height * scaleY),
            opacity: Double(pt.opacity),
            force: Double(pt.force),
            azimuth: Double(pt.azimuth),
            altitude: Double(pt.altitude)
          )
        )
      }
      totalPoints += pts.count
      strokeDTOs.append(
        LocalDmBoardStrokeDTO(
          id: "pk-\(idx)",
          inkType: encodeInkType(stroke.ink.inkType),
          color: encodeColor(stroke.ink.color),
          points: pts,
          boundEntryId: nil,
          authorRoleId: nil
        )
      )
    }
    let doc = LocalDmBoardStrokeDocumentDTO(version: 1, strokes: strokeDTOs)
    let encoder = JSONEncoder()
    guard let data = try? encoder.encode(doc), let json = String(data: data, encoding: .utf8) else {
      return ("{\"version\":1,\"strokes\":[]}", 0, 0)
    }
    return (json, strokeDTOs.count, totalPoints)
  }

  static func importDrawing(from json: String) -> (drawing: PKDrawing, strokeCount: Int, pointCount: Int) {
    guard let data = json.data(using: .utf8),
          let doc = try? JSONDecoder().decode(LocalDmBoardStrokeDocumentDTO.self, from: data) else {
      return (PKDrawing(), 0, 0)
    }
    var strokes: [PKStroke] = []
    var totalPoints = 0
    for item in doc.strokes {
      guard !item.points.isEmpty else { continue }
      let pkPoints = item.points.map { pt in
        PKStrokePoint(
          location: CGPoint(x: pt.x, y: pt.y),
          timeOffset: pt.timeOffset,
          size: CGSize(width: max(0.5, pt.width), height: max(0.5, pt.height)),
          opacity: CGFloat(min(max(pt.opacity, 0), 1)),
          force: CGFloat(max(0, pt.force)),
          azimuth: CGFloat(pt.azimuth),
          altitude: CGFloat(pt.altitude)
        )
      }
      totalPoints += pkPoints.count
      let color = UIColor(
        red: CGFloat(min(max(item.color.r, 0), 1)),
        green: CGFloat(min(max(item.color.g, 0), 1)),
        blue: CGFloat(min(max(item.color.b, 0), 1)),
        alpha: CGFloat(min(max(item.color.a, 0), 1))
      )
      let ink = PKInk(decodeInkType(item.inkType), color: color)
      let path = PKStrokePath(controlPoints: pkPoints, creationDate: Date())
      // Points are already baked into drawing coordinates on export; import with identity transform to avoid double-applying.
      strokes.append(PKStroke(ink: ink, path: path, transform: .identity))
    }
    return (PKDrawing(strokes: strokes), strokes.count, totalPoints)
  }
}

// MARK: - Board PKCanvasView with Bridged Undo

final class LocalDmBoardPKCanvasView: PKCanvasView {
  let bridgedUndoManager = LocalDmBoardBridgedUndoManager()

  override var undoManager: UndoManager? {
    bridgedUndoManager
  }

  override var canBecomeFirstResponder: Bool { true }
}

// MARK: - Board Element Container (Finger-Only Gestures, Pencil Passes Through)

private class LocalDmBoardElementView: UIView, UIGestureRecognizerDelegate {
  let elementId: String
  var onLongPressDrag: ((String, UIGestureRecognizer.State, CGPoint) -> Void)?
  var onLongPressMenu: ((String, CGPoint) -> Void)?
  var onTapElement: ((String) -> Void)?
  var onJumpSource: ((String) -> Void)?
  var onDeleteRequested: ((String) -> Void)?

  private var longPressStartOrigin: CGPoint = .zero
  private var longPressStartPoint: CGPoint = .zero
  private var didDragDuringLongPress = false

  private let stickerImageView = UIImageView()
  private let textLabel = UILabel()
  private let footerBar = UIView()
  private let sourceBadgeView = UIView()
  private let sourceBadgeLabel = UILabel()
  private let deleteBadgeView = UIView()
  private let deleteBadgeLabel = UILabel()

  private var currentImageDataUri: String?
  private var currentImageHeaders: [String: String]?
  private var currentKind: String = "text"

  init(elementId: String, frame: CGRect) {
    self.elementId = elementId
    super.init(frame: frame)
    layer.cornerRadius = 10
    clipsToBounds = true
    layer.borderWidth = 1
    layer.borderColor = UIColor(white: 1, alpha: 0.16).cgColor

    stickerImageView.contentMode = .scaleAspectFill
    stickerImageView.clipsToBounds = true
    stickerImageView.layer.cornerRadius = 6
    stickerImageView.backgroundColor = UIColor(red: 0.92, green: 0.91, blue: 0.86, alpha: 1.0)
    stickerImageView.isUserInteractionEnabled = false
    addSubview(stickerImageView)

    textLabel.numberOfLines = 0
    textLabel.lineBreakMode = .byTruncatingTail
    textLabel.font = UIFont.systemFont(ofSize: 15, weight: .regular)
    textLabel.textColor = UIColor(red: 0.95, green: 0.93, blue: 0.88, alpha: 1.0)
    textLabel.isUserInteractionEnabled = false
    addSubview(textLabel)

    footerBar.backgroundColor = .clear
    addSubview(footerBar)

    sourceBadgeView.layer.cornerRadius = 11
    sourceBadgeView.layer.borderWidth = 0.5
    sourceBadgeView.layer.borderColor = UIColor(white: 1, alpha: 0.22).cgColor
    sourceBadgeView.backgroundColor = UIColor(red: 0.08, green: 0.10, blue: 0.09, alpha: 0.84)
    sourceBadgeLabel.font = UIFont.systemFont(ofSize: 11, weight: .semibold)
    sourceBadgeLabel.textColor = UIColor(red: 0.93, green: 0.82, blue: 0.60, alpha: 1.0)
    sourceBadgeLabel.lineBreakMode = .byTruncatingTail
    sourceBadgeLabel.isUserInteractionEnabled = false
    sourceBadgeView.addSubview(sourceBadgeLabel)
    footerBar.addSubview(sourceBadgeView)

    let sourceTap = UITapGestureRecognizer(target: self, action: #selector(handleSourceTap(_:)))
    sourceTap.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    sourceTap.delegate = self
    sourceBadgeView.addGestureRecognizer(sourceTap)

    deleteBadgeView.layer.cornerRadius = 11
    deleteBadgeView.backgroundColor = UIColor(red: 0.08, green: 0.10, blue: 0.09, alpha: 0.78)
    deleteBadgeLabel.text = "删除"
    deleteBadgeLabel.font = UIFont.systemFont(ofSize: 11, weight: .medium)
    deleteBadgeLabel.textColor = UIColor(white: 0.82, alpha: 1.0)
    deleteBadgeLabel.textAlignment = .center
    deleteBadgeLabel.isUserInteractionEnabled = false
    deleteBadgeView.addSubview(deleteBadgeLabel)
    footerBar.addSubview(deleteBadgeView)

    let deleteTap = UITapGestureRecognizer(target: self, action: #selector(handleDeleteTap(_:)))
    deleteTap.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    deleteTap.delegate = self
    deleteBadgeView.addGestureRecognizer(deleteTap)

    // Finger-only long-press (~0.5s) to drag or open menu; Apple Pencil always writes on PKCanvasView.
    let longPress = UILongPressGestureRecognizer(target: self, action: #selector(handleLongPress(_:)))
    longPress.minimumPressDuration = 0.5
    longPress.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    longPress.delegate = self
    addGestureRecognizer(longPress)

    let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
    tap.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    tap.delegate = self
    tap.require(toFail: sourceTap)
    tap.require(toFail: deleteTap)
    addGestureRecognizer(tap)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func configure(item: LocalDmBoardElementDTO) {
    currentKind = item.kind
    let isSticker = item.kind == "sticker"
    let isCard = item.kind == "card"
    let isRecalledCard = isCard && (item.recalled == true)

    if isSticker {
      backgroundColor = UIColor(red: 0.95, green: 0.94, blue: 0.92, alpha: 0.96)
    } else if isCard {
      backgroundColor = UIColor(red: 0.09, green: 0.12, blue: 0.11, alpha: 0.96)
    } else {
      backgroundColor = UIColor(red: 0.14, green: 0.18, blue: 0.16, alpha: 0.92)
    }

    if isSticker {
      stickerImageView.isHidden = false
      textLabel.isHidden = true
      loadElementImage(from: item.imageDataUri, headers: item.imageHeaders)
    } else if isCard {
      if isRecalledCard {
        currentImageDataUri = nil
        currentImageHeaders = nil
        stickerImageView.image = nil
        stickerImageView.isHidden = true
        textLabel.isHidden = false
        textLabel.textAlignment = .center
        textLabel.textColor = UIColor(red: 0.96, green: 0.95, blue: 0.90, alpha: 0.56)
        let sub = item.sourceLabel?.trimmingCharacters(in: .whitespacesAndNewlines)
        textLabel.text = (sub?.isEmpty == false) ? "已收回\n\(sub!)" : "已收回\n这张线索卡已被主持人收回"
      } else if let uri = item.imageDataUri, !uri.isEmpty {
        stickerImageView.isHidden = false
        textLabel.isHidden = true
        loadElementImage(from: uri, headers: item.imageHeaders)
      } else {
        currentImageDataUri = nil
        currentImageHeaders = nil
        stickerImageView.image = nil
        stickerImageView.isHidden = true
        textLabel.isHidden = false
        textLabel.textAlignment = .center
        textLabel.textColor = UIColor(red: 0.95, green: 0.93, blue: 0.88, alpha: 1.0)
        let title = item.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let faceSuffix = (item.showBack == true) ? "（背面）" : ""
        textLabel.text = (title.isEmpty ? "线索卡" : title) + faceSuffix
      }
    } else {
      currentImageDataUri = nil
      currentImageHeaders = nil
      stickerImageView.image = nil
      stickerImageView.isHidden = true
      textLabel.isHidden = false
      textLabel.textAlignment = .left
      textLabel.textColor = UIColor(red: 0.95, green: 0.93, blue: 0.88, alpha: 1.0)
      let rawText = item.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      textLabel.text = rawText.isEmpty ? "点击输入笔记内容" : rawText
    }

    if let label = item.sourceLabel, !label.isEmpty {
      sourceBadgeView.isHidden = false
      sourceBadgeLabel.text = label
    } else if let author = item.authorLabel, !author.isEmpty {
      sourceBadgeView.isHidden = false
      sourceBadgeLabel.text = author
    } else {
      sourceBadgeView.isHidden = true
      sourceBadgeLabel.text = nil
    }

    deleteBadgeView.isHidden = (item.canDelete == false)
    alpha = (item.dimmed ?? false) ? 0.22 : 1.0
    setNeedsLayout()
  }

  private func loadElementImage(from uriOrBase64: String?, headers: [String: String]? = nil) {
    if uriOrBase64 == currentImageDataUri && headers == currentImageHeaders {
      return
    }
    currentImageDataUri = uriOrBase64
    currentImageHeaders = headers
    guard let raw = uriOrBase64, !raw.isEmpty else {
      stickerImageView.image = nil
      return
    }
    if raw.hasPrefix("file://"), let url = URL(string: raw) {
      if let data = try? Data(contentsOf: url), let img = UIImage(data: data) {
        stickerImageView.image = img
      } else {
        stickerImageView.image = nil
      }
      return
    }
    if raw.hasPrefix("http://") || raw.hasPrefix("https://"), let url = URL(string: raw) {
      stickerImageView.image = nil
      var request = URLRequest(url: url)
      if let headers = headers {
        for (key, value) in headers {
          request.setValue(value, forHTTPHeaderField: key)
        }
      }
      URLSession.shared.dataTask(with: request) { [weak self] data, _, _ in
        guard let data = data, let img = UIImage(data: data) else { return }
        DispatchQueue.main.async {
          guard let self = self, self.currentImageDataUri == raw else { return }
          self.stickerImageView.image = img
        }
      }.resume()
      return
    }
    stickerImageView.image = Self.decodeImage(from: raw)
  }

  private static func decodeImage(from uriOrBase64: String?) -> UIImage? {
    guard let raw = uriOrBase64, !raw.isEmpty else { return nil }
    let base64Part: String
    if let range = raw.range(of: ";base64,") {
      base64Part = String(raw[range.upperBound...])
    } else if raw.hasPrefix("data:") {
      return nil
    } else {
      base64Part = raw
    }
    guard let data = Data(base64Encoded: base64Part, options: .ignoreUnknownCharacters) else {
      return nil
    }
    return UIImage(data: data)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let pad: CGFloat = 10
    let footerH: CGFloat = 24
    let contentW = max(16, bounds.width - pad * 2)
    let contentH = max(24, bounds.height - pad * 2 - footerH - 6)

    stickerImageView.frame = CGRect(x: pad, y: pad, width: contentW, height: contentH)
    textLabel.frame = CGRect(x: pad, y: pad, width: contentW, height: contentH)

    footerBar.frame = CGRect(x: pad, y: bounds.height - pad - footerH, width: contentW, height: footerH)

    let deleteW: CGFloat = 42
    deleteBadgeView.frame = CGRect(x: contentW - deleteW, y: 1, width: deleteW, height: 22)
    deleteBadgeLabel.frame = deleteBadgeView.bounds

    if !sourceBadgeView.isHidden {
      let maxSourceW = max(48, contentW - deleteW - 8)
      let fitted = sourceBadgeLabel.sizeThatFits(CGSize(width: maxSourceW - 14, height: 22))
      let badgeW = min(maxSourceW, max(48, fitted.width + 14))
      sourceBadgeView.frame = CGRect(x: 0, y: 1, width: badgeW, height: 22)
      sourceBadgeLabel.frame = CGRect(x: 7, y: 0, width: badgeW - 14, height: 22)
    }
  }

  @objc private func handleLongPress(_ recognizer: UILongPressGestureRecognizer) {
    guard let host = superview else { return }
    let pt = recognizer.location(in: host)
    switch recognizer.state {
    case .began:
      longPressStartOrigin = frame.origin
      longPressStartPoint = pt
      didDragDuringLongPress = false
      alpha = 0.92
      onLongPressDrag?(elementId, .began, frame.origin)
    case .changed:
      let dx = pt.x - longPressStartPoint.x
      let dy = pt.y - longPressStartPoint.y
      if hypot(dx, dy) >= 4 {
        didDragDuringLongPress = true
      }
      let nextOrigin = CGPoint(
        x: max(12, longPressStartOrigin.x + dx),
        y: max(12, longPressStartOrigin.y + dy)
      )
      frame.origin = nextOrigin
      onLongPressDrag?(elementId, .changed, nextOrigin)
    case .ended:
      alpha = 1.0
      if didDragDuringLongPress {
        onLongPressDrag?(elementId, .ended, frame.origin)
      } else {
        onLongPressMenu?(elementId, frame.origin)
      }
    case .cancelled, .failed:
      alpha = 1.0
      onLongPressDrag?(elementId, recognizer.state, frame.origin)
    default:
      break
    }
  }

  @objc private func handleTap(_ recognizer: UITapGestureRecognizer) {
    if recognizer.state == .ended {
      onTapElement?(elementId)
    }
  }

  @objc private func handleSourceTap(_ recognizer: UITapGestureRecognizer) {
    if recognizer.state == .ended {
      onJumpSource?(elementId)
    }
  }

  @objc private func handleDeleteTap(_ recognizer: UITapGestureRecognizer) {
    if recognizer.state == .ended {
      onDeleteRequested?(elementId)
    }
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    return touch.type == .direct
  }
}

// MARK: - Board Canvas Manager

final class LocalDmBoardCanvasManager {
  static let shared = LocalDmBoardCanvasManager()

  // Reuse the single shared PKToolPicker from PencilCanvasManager (never allocate a second toolPicker).
  private var sharedToolPicker: PKToolPicker {
    PencilCanvasManager.shared.toolPicker
  }
  private var views: [String: WeakBoardRef] = [:]

  private struct WeakBoardRef {
    weak var view: LocalDmBoardCanvasView?
  }

  func register(_ view: LocalDmBoardCanvasView, instanceId: String) {
    views[instanceId] = WeakBoardRef(view: view)
  }

  func unregister(instanceId: String) {
    views.removeValue(forKey: instanceId)
  }

  func view(for instanceId: String?) -> LocalDmBoardCanvasView? {
    let key = instanceId ?? "personal"
    return views[key]?.view
  }

  func setToolPickerVisible(_ visible: Bool, for view: LocalDmBoardCanvasView) {
    let picker = sharedToolPicker
    picker.addObserver(view.canvasView)
    picker.setVisible(visible, forFirstResponder: view.canvasView)
    if visible {
      view.canvasView.becomeFirstResponder()
    } else if view.canvasView.isFirstResponder {
      view.canvasView.resignFirstResponder()
    }
  }
}

// MARK: - Viewport-Sized Tiled Dot Grid View (Constant Memory Across Zoom)

private final class LocalDmDotGridView: UIView {
  var baseSpacing: CGFloat = 28
  private var gridOffset: CGPoint = .zero
  private var gridZoomScale: CGFloat = 1.0
  var dotColor: UIColor = UIColor(red: 0.96, green: 0.93, blue: 0.88, alpha: 0.14) {
    didSet { setNeedsDisplay() }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = false
    backgroundColor = .clear
    isUserInteractionEnabled = false
    contentMode = .redraw
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  func updateViewport(offset: CGPoint, zoomScale: CGFloat) {
    let clampedScale = max(0.25, zoomScale)
    if abs(gridOffset.x - offset.x) > 0.25 || abs(gridOffset.y - offset.y) > 0.25 || abs(gridZoomScale - clampedScale) > 0.002 {
      gridOffset = offset
      gridZoomScale = clampedScale
      setNeedsDisplay()
    }
  }

  override func draw(_ rect: CGRect) {
    guard let ctx = UIGraphicsGetCurrentContext() else { return }
    let step = max(10, baseSpacing * gridZoomScale)
    ctx.setFillColor(dotColor.cgColor)
    let modX = gridOffset.x.truncatingRemainder(dividingBy: step)
    let modY = gridOffset.y.truncatingRemainder(dividingBy: step)
    var startX = -modX + step * 0.5
    if startX > 0 { startX -= step }
    var startY = -modY + step * 0.5
    if startY > 0 { startY -= step }
    let radius: CGFloat = 1.25
    var y = startY
    while y <= rect.maxY + step {
      var x = startX
      while x <= rect.maxX + step {
        ctx.fillEllipse(in: CGRect(x: x - radius, y: y - radius, width: radius * 2, height: radius * 2))
        x += step
      }
      y += step
    }
  }
}

// MARK: - Reusable Native Board Canvas View (Personal Board + Shared Board)

public final class LocalDmBoardCanvasView: ExpoView, PKCanvasViewDelegate, UIGestureRecognizerDelegate {
  let onReady = EventDispatcher()
  let onDrawingCommitted = EventDispatcher()
  let onElementMoved = EventDispatcher()
  let onElementSelected = EventDispatcher()
  let onElementJumpSource = EventDispatcher()
  let onElementDeleteRequested = EventDispatcher()
  let onElementLongPress = EventDispatcher()
  let onBlankLongPress = EventDispatcher()
  let onBlankTap = EventDispatcher()
  let onSystemUndoRedo = EventDispatcher()
  let onViewportChanged = EventDispatcher()

  var nextInstanceId = "personal"
  var nextAllowFingerDrawing = false
  var nextShowToolPicker = false
  var nextReadOnly = false
  var nextFixedLocalCanvas = false
  var nextElementsJson = "[]"
  var nextReadOnlyStrokesJson = ""

  private var currentInstanceId = "personal"
  private let contentSize = CGSize(width: 12000, height: 12000)
  private let dotGridView = LocalDmDotGridView()
  private let elementLayer = UIView()
  private let readOnlyCanvasView = PKCanvasView()
  let canvasView = LocalDmBoardPKCanvasView()
  private let hScrollIndicator = UIView()
  private let vScrollIndicator = UIView()
  private var hideScrollbarsWorkItem: DispatchWorkItem?
  private var elementViews: [String: LocalDmBoardElementView] = [:]
  private var isApplyingProgrammaticDrawing = false
  private var lastReadOnlyStrokesJson = ""
  private var blankLongPressRecognizer: UILongPressGestureRecognizer?
  private var blankTapRecognizer: UITapGestureRecognizer?
  private var didCenterInitialViewport = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = UIColor(red: 0.086, green: 0.114, blue: 0.102, alpha: 1.0)
    clipsToBounds = true

    canvasView.backgroundColor = .clear
    canvasView.isOpaque = false
    canvasView.contentSize = contentSize
    canvasView.minimumZoomScale = 0.5
    canvasView.maximumZoomScale = 3.0
    canvasView.drawingPolicy = .pencilOnly
    canvasView.tool = PKInkingTool(.pen, color: UIColor(red: 0.96, green: 0.93, blue: 0.88, alpha: 1.0), width: 3.5)
    canvasView.delegate = self

    readOnlyCanvasView.backgroundColor = .clear
    readOnlyCanvasView.isOpaque = false
    readOnlyCanvasView.isUserInteractionEnabled = false
    readOnlyCanvasView.isScrollEnabled = false
    readOnlyCanvasView.contentSize = contentSize
    readOnlyCanvasView.minimumZoomScale = 0.5
    readOnlyCanvasView.maximumZoomScale = 3.0
    readOnlyCanvasView.layer.anchorPoint = .zero
    readOnlyCanvasView.frame = CGRect(origin: .zero, size: contentSize)

    elementLayer.backgroundColor = .clear
    elementLayer.layer.anchorPoint = .zero
    elementLayer.bounds = CGRect(origin: .zero, size: contentSize)
    elementLayer.layer.position = .zero

    canvasView.insertSubview(readOnlyCanvasView, at: 0)
    canvasView.insertSubview(elementLayer, at: 0)
    addSubview(dotGridView)
    addSubview(canvasView)

    for bar in [hScrollIndicator, vScrollIndicator] {
      bar.backgroundColor = UIColor(red: 0.96, green: 0.93, blue: 0.88, alpha: 0.52)
      bar.layer.cornerRadius = 2.5
      bar.isUserInteractionEnabled = false
      bar.alpha = 0
      addSubview(bar)
    }

    syncContentLayers()

    let blankLongPress = UILongPressGestureRecognizer(target: self, action: #selector(handleBlankLongPress(_:)))
    blankLongPress.minimumPressDuration = 0.5
    blankLongPress.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    blankLongPress.delegate = self
    canvasView.addGestureRecognizer(blankLongPress)
    blankLongPressRecognizer = blankLongPress

    let blankTap = UITapGestureRecognizer(target: self, action: #selector(handleBlankTap(_:)))
    blankTap.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    blankTap.delegate = self
    blankTap.cancelsTouchesInView = false
    canvasView.addGestureRecognizer(blankTap)
    blankTapRecognizer = blankTap

    canvasView.bridgedUndoManager.onUndoRequested = { [weak self] in
      self?.onSystemUndoRedo(["action": "undo"])
    }
    canvasView.bridgedUndoManager.onRedoRequested = { [weak self] in
      self?.onSystemUndoRedo(["action": "redo"])
    }

    LocalDmBoardCanvasManager.shared.register(self, instanceId: currentInstanceId)
    onReady([
      "instanceId": currentInstanceId,
      "offsetX": Double(canvasView.contentOffset.x),
      "offsetY": Double(canvasView.contentOffset.y),
      "zoomScale": Double(canvasView.zoomScale),
    ])
  }

  deinit {
    hideScrollbarsWorkItem?.cancel()
    LocalDmBoardCanvasManager.shared.unregister(instanceId: currentInstanceId)
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      LocalDmBoardCanvasManager.shared.setToolPickerVisible(nextShowToolPicker && !nextReadOnly, for: self)
    }
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    dotGridView.frame = bounds
    canvasView.frame = bounds
    if nextFixedLocalCanvas {
      canvasView.contentSize = bounds.size
      canvasView.contentOffset = .zero
    } else if !didCenterInitialViewport && bounds.width > 10 && bounds.height > 10 {
      didCenterInitialViewport = true
      let startX = max(0, (contentSize.width - bounds.width) * 0.5)
      let startY = max(0, (contentSize.height - bounds.height) * 0.5)
      canvasView.contentOffset = CGPoint(x: startX, y: startY)
    }
    syncContentLayers()
  }

  /// Keep viewport-sized dotGridView, readOnlyCanvasView and elementLayer aligned with PKCanvasView's zoomScale and content origin.
  private func syncContentLayers() {
    if nextFixedLocalCanvas {
      dotGridView.isHidden = true
      hScrollIndicator.isHidden = true
      vScrollIndicator.isHidden = true
      readOnlyCanvasView.isHidden = true
      elementLayer.isHidden = true
      return
    }

    dotGridView.isHidden = false
    hScrollIndicator.isHidden = false
    vScrollIndicator.isHidden = false
    readOnlyCanvasView.isHidden = false
    elementLayer.isHidden = false

    let scale = max(canvasView.minimumZoomScale, min(canvasView.maximumZoomScale, canvasView.zoomScale))
    let scaledSize = CGSize(width: contentSize.width * scale, height: contentSize.height * scale)

    dotGridView.frame = bounds
    dotGridView.updateViewport(offset: canvasView.contentOffset, zoomScale: scale)

    readOnlyCanvasView.frame = CGRect(origin: .zero, size: scaledSize)
    if abs(readOnlyCanvasView.zoomScale - scale) > 0.0001 {
      readOnlyCanvasView.zoomScale = scale
    }
    readOnlyCanvasView.contentOffset = .zero

    elementLayer.transform = CGAffineTransform(scaleX: scale, y: scale)
    elementLayer.layer.position = .zero
  }

  private func computeContentBounds() -> CGRect {
    let scale = max(0.1, canvasView.zoomScale)
    let visibleRect = CGRect(
      x: canvasView.contentOffset.x / scale,
      y: canvasView.contentOffset.y / scale,
      width: max(1, bounds.width / scale),
      height: max(1, bounds.height / scale)
    )
    var unionRect = visibleRect
    if !canvasView.drawing.bounds.isEmpty {
      unionRect = unionRect.union(canvasView.drawing.bounds)
    }
    if !readOnlyCanvasView.drawing.bounds.isEmpty {
      unionRect = unionRect.union(readOnlyCanvasView.drawing.bounds)
    }
    for el in elementViews.values where !el.isHidden {
      unionRect = unionRect.union(el.frame)
    }
    return unionRect
  }

  private func updateScrollIndicators(reveal: Bool) {
    guard !nextFixedLocalCanvas, bounds.width > 40, bounds.height > 40 else {
      hScrollIndicator.alpha = 0
      vScrollIndicator.alpha = 0
      return
    }
    let scale = max(0.1, canvasView.zoomScale)
    let visibleRect = CGRect(
      x: canvasView.contentOffset.x / scale,
      y: canvasView.contentOffset.y / scale,
      width: max(1, bounds.width / scale),
      height: max(1, bounds.height / scale)
    )
    let unionRect = computeContentBounds()
    let inset: CGFloat = 16
    let minThumb: CGFloat = 36

    let trackW = max(minThumb, bounds.width - inset * 2 - 12)
    let hRatio = min(1, max(0, visibleRect.width / max(visibleRect.width, unionRect.width)))
    let thumbW = max(minThumb, trackW * hRatio)
    let hRange = max(0, unionRect.width - visibleRect.width)
    let hProgress = hRange > 1 ? min(1, max(0, (visibleRect.minX - unionRect.minX) / hRange)) : 0
    let thumbX = inset + (trackW - thumbW) * hProgress
    hScrollIndicator.frame = CGRect(x: thumbX, y: bounds.height - 10, width: thumbW, height: 5)

    let trackH = max(minThumb, bounds.height - inset * 2 - 12)
    let vRatio = min(1, max(0, visibleRect.height / max(visibleRect.height, unionRect.height)))
    let thumbH = max(minThumb, trackH * vRatio)
    let vRange = max(0, unionRect.height - visibleRect.height)
    let vProgress = vRange > 1 ? min(1, max(0, (visibleRect.minY - unionRect.minY) / vRange)) : 0
    let thumbY = inset + (trackH - thumbH) * vProgress
    vScrollIndicator.frame = CGRect(x: bounds.width - 10, y: thumbY, width: 5, height: thumbH)

    if reveal {
      hideScrollbarsWorkItem?.cancel()
      UIView.animate(withDuration: 0.14) {
        self.hScrollIndicator.alpha = 1
        self.vScrollIndicator.alpha = 1
      }
      let workItem = DispatchWorkItem { [weak self] in
        UIView.animate(withDuration: 0.28) {
          self?.hScrollIndicator.alpha = 0
          self?.vScrollIndicator.alpha = 0
        }
      }
      hideScrollbarsWorkItem = workItem
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.9, execute: workItem)
    }
  }

  @objc private func handleBlankTap(_ recognizer: UITapGestureRecognizer) {
    guard recognizer.state == .ended else { return }
    onBlankTap([:])
  }

  @objc private func handleBlankLongPress(_ recognizer: UILongPressGestureRecognizer) {
    guard recognizer.state == .began, !nextReadOnly else { return }
    let ptInContent = recognizer.location(in: elementLayer)
    let ptInSelf = recognizer.location(in: self)
    onBlankLongPress([
      "x": Double(max(12, ptInContent.x)),
      "y": Double(max(12, ptInContent.y)),
      "viewX": Double(max(12, ptInSelf.x)),
      "viewY": Double(max(12, ptInSelf.y)),
    ])
  }

  public func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard touch.type == .direct else { return false }
    if gestureRecognizer === blankLongPressRecognizer || gestureRecognizer === blankTapRecognizer {
      let pt = touch.location(in: elementLayer)
      for elementView in elementViews.values where !elementView.isHidden {
        if elementView.frame.contains(pt) {
          return false
        }
      }
    }
    return true
  }

  func commitProps() {
    if nextInstanceId != currentInstanceId {
      LocalDmBoardCanvasManager.shared.unregister(instanceId: currentInstanceId)
      currentInstanceId = nextInstanceId
      LocalDmBoardCanvasManager.shared.register(self, instanceId: currentInstanceId)
    }
    if nextFixedLocalCanvas {
      backgroundColor = .clear
      canvasView.minimumZoomScale = 1.0
      canvasView.maximumZoomScale = 1.0
      canvasView.zoomScale = 1.0
      canvasView.isScrollEnabled = false
      canvasView.contentSize = bounds.size
      canvasView.contentOffset = .zero
    } else {
      backgroundColor = UIColor(red: 0.086, green: 0.114, blue: 0.102, alpha: 1.0)
      canvasView.minimumZoomScale = 0.5
      canvasView.maximumZoomScale = 3.0
      canvasView.isScrollEnabled = true
      canvasView.contentSize = contentSize
    }
    canvasView.drawingPolicy = nextAllowFingerDrawing ? .anyInput : .pencilOnly
    canvasView.isUserInteractionEnabled = !nextReadOnly
    LocalDmBoardCanvasManager.shared.setToolPickerVisible(nextShowToolPicker && !nextReadOnly, for: self)
    applyElements(json: nextElementsJson)
    if nextReadOnlyStrokesJson != lastReadOnlyStrokesJson {
      lastReadOnlyStrokesJson = nextReadOnlyStrokesJson
      if nextReadOnlyStrokesJson.isEmpty {
        readOnlyCanvasView.drawing = PKDrawing()
      } else {
        let decoded = LocalDmBoardStrokeCodec.importDrawing(from: nextReadOnlyStrokesJson)
        readOnlyCanvasView.drawing = decoded.drawing
      }
    }
    syncContentLayers()
  }

  private func applyElements(json: String) {
    guard let data = json.data(using: .utf8),
          let items = try? JSONDecoder().decode([LocalDmBoardElementDTO].self, from: data) else {
      return
    }
    let activeIds = Set(items.map(\.id))
    for (id, view) in elementViews where !activeIds.contains(id) {
      view.removeFromSuperview()
      elementViews.removeValue(forKey: id)
    }
    for item in items {
      let frame = CGRect(x: item.x, y: item.y, width: max(80, item.width), height: max(48, item.height))
      let view: LocalDmBoardElementView
      if let existing = elementViews[item.id] {
        view = existing
        view.frame = frame
      } else {
        view = LocalDmBoardElementView(elementId: item.id, frame: frame)
        view.onLongPressDrag = { [weak self] id, state, origin in
          if state == .ended {
            self?.onElementMoved(["id": id, "x": Double(origin.x), "y": Double(origin.y)])
          }
        }
        view.onLongPressMenu = { [weak self, weak view] id, origin in
          guard let self = self else { return }
          let viewPoint = view.map { self.elementLayer.convert($0.frame.origin, to: self) }
            ?? self.elementLayer.convert(origin, to: self)
          self.onElementLongPress([
            "id": id,
            "x": Double(origin.x),
            "y": Double(origin.y),
            "viewX": Double(viewPoint.x),
            "viewY": Double(viewPoint.y),
          ])
        }
        view.onTapElement = { [weak self] id in
          self?.onElementSelected(["id": id])
        }
        view.onJumpSource = { [weak self] id in
          self?.onElementJumpSource(["id": id])
        }
        view.onDeleteRequested = { [weak self] id in
          self?.onElementDeleteRequested(["id": id])
        }
        elementLayer.addSubview(view)
        elementViews[item.id] = view
      }
      view.configure(item: item)
    }
  }

  public func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
    guard !isApplyingProgrammaticDrawing else { return }
    let exported = LocalDmBoardStrokeCodec.exportDrawing(canvasView.drawing)
    onDrawingCommitted([
      "json": exported.json,
      "strokeCount": exported.strokeCount,
      "pointCount": exported.pointCount,
    ])
  }

  private func emitViewportChanged() {
    let contentBounds = computeContentBounds()
    onViewportChanged([
      "offsetX": Double(canvasView.contentOffset.x),
      "offsetY": Double(canvasView.contentOffset.y),
      "zoomScale": Double(canvasView.zoomScale),
      "viewportWidth": Double(bounds.width),
      "viewportHeight": Double(bounds.height),
      "contentMinX": Double(contentBounds.minX),
      "contentMinY": Double(contentBounds.minY),
      "contentWidth": Double(contentBounds.width),
      "contentHeight": Double(contentBounds.height),
    ])
  }

  public func scrollViewDidScroll(_ scrollView: UIScrollView) {
    guard scrollView === canvasView else { return }
    syncContentLayers()
    updateScrollIndicators(reveal: true)
    emitViewportChanged()
  }

  public func scrollViewDidZoom(_ scrollView: UIScrollView) {
    guard scrollView === canvasView else { return }
    syncContentLayers()
    updateScrollIndicators(reveal: true)
    emitViewportChanged()
  }

  func exportStrokes() -> [String: Any] {
    let res = LocalDmBoardStrokeCodec.exportDrawing(canvasView.drawing)
    return [
      "json": res.json,
      "strokeCount": res.strokeCount,
      "pointCount": res.pointCount,
    ]
  }

  func applyStrokes(json: String) -> [String: Any] {
    let res = LocalDmBoardStrokeCodec.importDrawing(from: json)
    isApplyingProgrammaticDrawing = true
    canvasView.drawing = res.drawing
    isApplyingProgrammaticDrawing = false
    return [
      "applied": true,
      "strokeCount": res.strokeCount,
      "pointCount": res.pointCount,
    ]
  }

  func syncUndoState(canUndo: Bool, canRedo: Bool) {
    canvasView.bridgedUndoManager.syncExternalState(canUndo: canUndo, canRedo: canRedo)
  }

  func clearCanvasDrawing() {
    isApplyingProgrammaticDrawing = true
    canvasView.drawing = PKDrawing()
    isApplyingProgrammaticDrawing = false
  }

  func scrollToPoint(x: Double, y: Double) {
    let scale = max(canvasView.minimumZoomScale, min(canvasView.maximumZoomScale, canvasView.zoomScale))
    let maxX = max(0, contentSize.width * scale - bounds.width)
    let maxY = max(0, contentSize.height * scale - bounds.height)
    let target = CGPoint(
      x: max(0, min(maxX, CGFloat(x) * scale - bounds.width * 0.35)),
      y: max(0, min(maxY, CGFloat(y) * scale - bounds.height * 0.35))
    )
    canvasView.setContentOffset(target, animated: true)
  }
}

// MARK: - Expo Module Definition

public class LocalDmBoardCanvasModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LocalDmBoardCanvas")

    AsyncFunction("exportStrokes") { (instanceId: String?, promise: Promise) in
      DispatchQueue.main.async {
        guard let view = LocalDmBoardCanvasManager.shared.view(for: instanceId) else {
          promise.resolve(["json": "{\"version\":1,\"strokes\":[]}", "strokeCount": 0, "pointCount": 0])
          return
        }
        promise.resolve(view.exportStrokes())
      }
    }

    AsyncFunction("applyStrokes") { (instanceId: String?, json: String, promise: Promise) in
      DispatchQueue.main.async {
        guard let view = LocalDmBoardCanvasManager.shared.view(for: instanceId) else {
          promise.resolve(["applied": false, "strokeCount": 0, "pointCount": 0])
          return
        }
        promise.resolve(view.applyStrokes(json: json))
      }
    }

    AsyncFunction("syncUndoState") { (instanceId: String?, canUndo: Bool, canRedo: Bool) in
      DispatchQueue.main.async {
        LocalDmBoardCanvasManager.shared.view(for: instanceId)?.syncUndoState(canUndo: canUndo, canRedo: canRedo)
      }
    }

    AsyncFunction("setToolPickerVisible") { (instanceId: String?, visible: Bool) in
      DispatchQueue.main.async {
        guard let view = LocalDmBoardCanvasManager.shared.view(for: instanceId) else { return }
        LocalDmBoardCanvasManager.shared.setToolPickerVisible(visible, for: view)
      }
    }

    AsyncFunction("clearCanvas") { (instanceId: String?) in
      DispatchQueue.main.async {
        LocalDmBoardCanvasManager.shared.view(for: instanceId)?.clearCanvasDrawing()
      }
    }

    AsyncFunction("scrollToPoint") { (instanceId: String?, x: Double, y: Double) in
      DispatchQueue.main.async {
        LocalDmBoardCanvasManager.shared.view(for: instanceId)?.scrollToPoint(x: x, y: y)
      }
    }

    View(LocalDmBoardCanvasView.self) {
      Events(
        "onReady",
        "onDrawingCommitted",
        "onElementMoved",
        "onElementSelected",
        "onElementJumpSource",
        "onElementDeleteRequested",
        "onElementLongPress",
        "onBlankLongPress",
        "onBlankTap",
        "onSystemUndoRedo",
        "onViewportChanged"
      )

      Prop("instanceId") { (view: LocalDmBoardCanvasView, v: String?) in view.nextInstanceId = v ?? "personal" }
      Prop("allowFingerDrawing") { (view: LocalDmBoardCanvasView, v: Bool?) in view.nextAllowFingerDrawing = v ?? false }
      Prop("showToolPicker") { (view: LocalDmBoardCanvasView, v: Bool?) in view.nextShowToolPicker = v ?? false }
      Prop("readOnly") { (view: LocalDmBoardCanvasView, v: Bool?) in view.nextReadOnly = v ?? false }
      Prop("fixedLocalCanvas") { (view: LocalDmBoardCanvasView, v: Bool?) in view.nextFixedLocalCanvas = v ?? false }
      Prop("elementsJson") { (view: LocalDmBoardCanvasView, v: String?) in view.nextElementsJson = v ?? "[]" }
      Prop("readOnlyStrokesJson") { (view: LocalDmBoardCanvasView, v: String?) in view.nextReadOnlyStrokesJson = v ?? "" }

      OnViewDidUpdateProps { (view: LocalDmBoardCanvasView) in
        view.commitProps()
      }
    }
  }
}
