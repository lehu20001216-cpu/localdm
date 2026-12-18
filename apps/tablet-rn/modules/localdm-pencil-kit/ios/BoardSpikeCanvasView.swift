import ExpoModulesCore
import PencilKit
import UIKit
import UIKit.UIGestureRecognizerSubclass

// MARK: - Bridged UndoManager (Boundary 9)

/// Intercepts PKToolPicker undo/redo buttons and iOS 3-finger swipe undo/redo gestures,
/// forwarding them exclusively to the unified self-made command stack so PencilKit never
/// maintains a competing undo stack.
final class BoardSpikeBridgedUndoManager: UndoManager {
  var onRequestUndo: ((String) -> Void)?
  var onRequestRedo: ((String) -> Void)?

  private var externalCanUndo = false
  private var externalCanRedo = false

  override init() {
    super.init()
    groupsByEvent = false
    super.disableUndoRegistration()
  }

  override var canUndo: Bool { externalCanUndo }
  override var canRedo: Bool { externalCanRedo }

  override func enableUndoRegistration() {
    // No-op: keep undo registration permanently disabled so selector, block,
    // and invocation registration paths are all swallowed without throwing.
  }

  override func disableUndoRegistration() {
    // No-op: registration is disabled in init() and must remain disabled.
  }

  override func beginUndoGrouping() {
    // No-op: prevent PKCanvasView from opening nested groups while disabled.
  }

  override func endUndoGrouping() {
    // No-op: paired with beginUndoGrouping().
  }

  override func registerUndo(withTarget target: Any, selector: Selector, object anObject: Any?) {
    // Intentionally swallow PKCanvasView's internal undo registrations.
    // All stroke/element mutations are tracked by the single unified command stack.
  }

  override func undo() {
    guard externalCanUndo else { return }
    onRequestUndo?("system_undo_manager")
  }

  override func undoNestedGroup() {
    guard externalCanUndo else { return }
    onRequestUndo?("system_undo_manager")
  }

  override func redo() {
    guard externalCanRedo else { return }
    onRequestRedo?("system_undo_manager")
  }

  func syncExternalState(canUndo: Bool, canRedo: Bool) {
    let changed = (externalCanUndo != canUndo) || (externalCanRedo != canRedo)
    externalCanUndo = canUndo
    externalCanRedo = canRedo
    super.removeAllActions()
    if changed {
      NotificationCenter.default.post(name: .NSUndoManagerCheckpoint, object: self)
      NotificationCenter.default.post(name: .NSUndoManagerDidCloseUndoGroup, object: self)
    }
  }
}

// MARK: - Custom PKCanvasView with Bridged UndoManager

final class BoardSpikePKCanvasView: PKCanvasView {
  let bridgedUndoManager = BoardSpikeBridgedUndoManager()

  override init(frame: CGRect) {
    super.init(frame: frame)
    overrideUserInterfaceStyle = .dark
  }

  required init?(coder: NSCoder) {
    super.init(coder: coder)
    overrideUserInterfaceStyle = .dark
  }

  override var undoManager: UndoManager? { bridgedUndoManager }

  override var canBecomeFirstResponder: Bool { true }

  override var editingInteractionConfiguration: UIEditingInteractionConfiguration {
    .default
  }

  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
    false
  }
}

/// Lightweight direct-touch tracker attached to `BoardSpikeCanvasView` that monitors
/// active finger touches landing inside `elementsLayer` so `PKCanvasView.drawingPolicy`
/// switches to `.pencilOnly` while any finger is on an element (preventing finger ink on
/// stickers/text boxes without ever swallowing simultaneous Apple Pencil strokes).
private final class BoardSpikeElementFingerTrackerGestureRecognizer: UIGestureRecognizer {
  private(set) var activeTouchIds: Set<ObjectIdentifier> = []
  var isTouchOnElement: ((UITouch) -> Bool)?
  var onActiveTouchesChanged: (() -> Void)?

  var hasActiveElementFingers: Bool {
    !activeTouchIds.isEmpty
  }

  override init(target: Any?, action: Selector?) {
    super.init(target: target, action: action)
    allowedTouchTypes = [UITouch.TouchType.direct.rawValue as NSNumber]
    cancelsTouchesInView = false
    delaysTouchesBegan = false
    delaysTouchesEnded = false
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    super.touchesBegan(touches, with: event)
    var didInsert = false
    for touch in touches where touch.type == .direct {
      if isTouchOnElement?(touch) == true {
        activeTouchIds.insert(ObjectIdentifier(touch))
        didInsert = true
      }
    }
    if didInsert {
      onActiveTouchesChanged?()
    }
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    super.touchesEnded(touches, with: event)
    removeTouches(touches)
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    super.touchesCancelled(touches, with: event)
    removeTouches(touches)
  }

  override func reset() {
    super.reset()
    if !activeTouchIds.isEmpty {
      activeTouchIds.removeAll()
      onActiveTouchesChanged?()
    }
  }

  func clearActiveTouches() {
    if !activeTouchIds.isEmpty {
      activeTouchIds.removeAll()
      onActiveTouchesChanged?()
    }
  }

  private func removeTouches(_ touches: Set<UITouch>) {
    var didRemove = false
    for touch in touches {
      if activeTouchIds.remove(ObjectIdentifier(touch)) != nil {
        didRemove = true
      }
    }
    if didRemove {
      onActiveTouchesChanged?()
    }
  }
}

// MARK: - Cross-Platform Point-Array Stroke Codec (Boundary 10)

struct BoardSpikeColorDTO: Codable {
  let r: Double
  let g: Double
  let b: Double
  let a: Double
}

struct BoardSpikeStrokePointDTO: Codable {
  let x: Double
  let y: Double
  let timeOffset: Double
  let width: Double
  let height: Double
  let opacity: Double
  let force: Double
  let azimuth: Double
  let altitude: Double
  let secondaryScale: Double?
}

struct BoardSpikeMaskElementDTO: Codable {
  let op: String // "M" | "L" | "Q" | "C" | "Z"
  let points: [Double]
}

struct BoardSpikeStrokeDTO: Codable {
  let inkType: String
  let color: BoardSpikeColorDTO
  let transform: [Double]
  let creationTime: Double
  let randomSeed: UInt32?
  let mask: [BoardSpikeMaskElementDTO]?
  let points: [BoardSpikeStrokePointDTO]
}

struct BoardSpikeStrokeDocumentDTO: Codable {
  let version: Int
  let strokes: [BoardSpikeStrokeDTO]
}

struct BoardSpikeStrokeExportResult {
  let json: String
  let strokeCount: Int
  let pointCount: Int
  let byteLength: Int
  let serializeMs: Double
}

struct BoardSpikeStrokeImportResult {
  let drawing: PKDrawing
  let strokeCount: Int
  let pointCount: Int
  let deserializeMs: Double
}

enum BoardSpikeStrokeCodec {
  private static func encodeInkType(_ inkType: PKInk.InkType) -> String {
    if #available(iOS 17.0, *) {
      switch inkType {
      case .monoline: return "monoline"
      case .fountainPen: return "fountainPen"
      case .watercolor: return "watercolor"
      case .crayon: return "crayon"
      default: break
      }
    }
    switch inkType {
    case .pen: return "pen"
    case .pencil: return "pencil"
    case .marker: return "marker"
    default: return "pen"
    }
  }

  private static func decodeInkType(_ raw: String) -> PKInk.InkType {
    if #available(iOS 17.0, *) {
      switch raw {
      case "monoline": return .monoline
      case "fountainPen": return .fountainPen
      case "watercolor": return .watercolor
      case "crayon": return .crayon
      default: break
      }
    }
    switch raw {
    case "pencil": return .pencil
    case "marker": return .marker
    case "crayon": return .pencil
    default: return .pen
    }
  }

  private static func encodeColor(_ uiColor: UIColor) -> BoardSpikeColorDTO {
    let resolved = uiColor.resolvedColor(with: UITraitCollection(userInterfaceStyle: .dark))
    if let srgb = CGColorSpace(name: CGColorSpace.sRGB),
       let converted = resolved.cgColor.converted(to: srgb, intent: .defaultIntent, options: nil),
       let components = converted.components,
       components.count >= 3 {
      let alpha = components.count >= 4 ? Double(components[3]) : Double(converted.alpha)
      return BoardSpikeColorDTO(
        r: clamp01(Double(components[0])),
        g: clamp01(Double(components[1])),
        b: clamp01(Double(components[2])),
        a: clamp01(alpha)
      )
    }
    var r: CGFloat = 1
    var g: CGFloat = 1
    var b: CGFloat = 1
    var a: CGFloat = 1
    resolved.getRed(&r, green: &g, blue: &b, alpha: &a)
    return BoardSpikeColorDTO(
      r: clamp01(Double(r)),
      g: clamp01(Double(g)),
      b: clamp01(Double(b)),
      a: clamp01(Double(a))
    )
  }

  private static func clamp01(_ value: Double) -> Double {
    guard value.isFinite else { return 0 }
    return min(max(value, 0), 1)
  }

  private static func finite(_ value: Double, fallback: Double = 0) -> Double {
    value.isFinite ? value : fallback
  }

  private static func encodeMask(_ mask: UIBezierPath?) -> [BoardSpikeMaskElementDTO]? {
    guard let mask else { return nil }
    var elements: [BoardSpikeMaskElementDTO] = []
    mask.cgPath.applyWithBlock { elementPtr in
      let element = elementPtr.pointee
      let pts = element.points
      switch element.type {
      case .moveToPoint:
        elements.append(
          BoardSpikeMaskElementDTO(
            op: "M",
            points: [finite(Double(pts[0].x)), finite(Double(pts[0].y))]
          )
        )
      case .addLineToPoint:
        elements.append(
          BoardSpikeMaskElementDTO(
            op: "L",
            points: [finite(Double(pts[0].x)), finite(Double(pts[0].y))]
          )
        )
      case .addQuadCurveToPoint:
        elements.append(
          BoardSpikeMaskElementDTO(
            op: "Q",
            points: [
              finite(Double(pts[0].x)), finite(Double(pts[0].y)),
              finite(Double(pts[1].x)), finite(Double(pts[1].y)),
            ]
          )
        )
      case .addCurveToPoint:
        elements.append(
          BoardSpikeMaskElementDTO(
            op: "C",
            points: [
              finite(Double(pts[0].x)), finite(Double(pts[0].y)),
              finite(Double(pts[1].x)), finite(Double(pts[1].y)),
              finite(Double(pts[2].x)), finite(Double(pts[2].y)),
            ]
          )
        )
      case .closeSubpath:
        elements.append(BoardSpikeMaskElementDTO(op: "Z", points: []))
      @unknown default:
        break
      }
    }
    return elements.isEmpty ? nil : elements
  }

  private static func decodeMask(_ elements: [BoardSpikeMaskElementDTO]?) -> UIBezierPath? {
    guard let elements, !elements.isEmpty else { return nil }
    let path = UIBezierPath()
    var hasCommand = false
    for el in elements {
      switch el.op {
      case "M":
        guard el.points.count >= 2 else { continue }
        path.move(to: CGPoint(x: finite(el.points[0]), y: finite(el.points[1])))
        hasCommand = true
      case "L":
        guard el.points.count >= 2 else { continue }
        path.addLine(to: CGPoint(x: finite(el.points[0]), y: finite(el.points[1])))
        hasCommand = true
      case "Q":
        guard el.points.count >= 4 else { continue }
        path.addQuadCurve(
          to: CGPoint(x: finite(el.points[2]), y: finite(el.points[3])),
          controlPoint: CGPoint(x: finite(el.points[0]), y: finite(el.points[1]))
        )
        hasCommand = true
      case "C":
        guard el.points.count >= 6 else { continue }
        path.addCurve(
          to: CGPoint(x: finite(el.points[4]), y: finite(el.points[5])),
          controlPoint1: CGPoint(x: finite(el.points[0]), y: finite(el.points[1])),
          controlPoint2: CGPoint(x: finite(el.points[2]), y: finite(el.points[3]))
        )
        hasCommand = true
      case "Z":
        path.close()
        hasCommand = true
      default:
        continue
      }
    }
    return hasCommand ? path : nil
  }

  static func exportDrawing(_ drawing: PKDrawing) -> BoardSpikeStrokeExportResult {
    let start = CACurrentMediaTime()
    var totalPoints = 0
    var encodedStrokes: [BoardSpikeStrokeDTO] = []
    encodedStrokes.reserveCapacity(drawing.strokes.count)

    for stroke in drawing.strokes {
      let path = stroke.path
      var encodedPoints: [BoardSpikeStrokePointDTO] = []
      encodedPoints.reserveCapacity(path.count)
      for point in path {
        let secondaryScale: Double?
        if #available(iOS 17.0, *) {
          secondaryScale = max(0, finite(Double(point.secondaryScale), fallback: 1.0))
        } else {
          secondaryScale = nil
        }
        encodedPoints.append(
          BoardSpikeStrokePointDTO(
            x: finite(Double(point.location.x)),
            y: finite(Double(point.location.y)),
            timeOffset: max(0, finite(point.timeOffset)),
            width: max(0.1, finite(Double(point.size.width), fallback: 1)),
            height: max(0.1, finite(Double(point.size.height), fallback: 1)),
            opacity: clamp01(Double(point.opacity)),
            force: max(0, finite(Double(point.force))),
            azimuth: finite(Double(point.azimuth)),
            altitude: finite(Double(point.altitude), fallback: Double.pi * 0.5),
            secondaryScale: secondaryScale
          )
        )
      }
      totalPoints += encodedPoints.count
      let t = stroke.transform
      encodedStrokes.append(
        BoardSpikeStrokeDTO(
          inkType: encodeInkType(stroke.ink.inkType),
          color: encodeColor(stroke.ink.color),
          transform: [
            finite(Double(t.a), fallback: 1),
            finite(Double(t.b), fallback: 0),
            finite(Double(t.c), fallback: 0),
            finite(Double(t.d), fallback: 1),
            finite(Double(t.tx), fallback: 0),
            finite(Double(t.ty), fallback: 0),
          ],
          creationTime: finite(path.creationDate.timeIntervalSince1970),
          randomSeed: stroke.randomSeed,
          mask: encodeMask(stroke.mask),
          points: encodedPoints
        )
      )
    }

    let document = BoardSpikeStrokeDocumentDTO(version: 1, strokes: encodedStrokes)
    let encoder = JSONEncoder()
    let data = (try? encoder.encode(document)) ?? Data("{\"version\":1,\"strokes\":[]}".utf8)
    let json = String(data: data, encoding: .utf8) ?? "{\"version\":1,\"strokes\":[]}"
    let elapsedMs = (CACurrentMediaTime() - start) * 1000.0
    return BoardSpikeStrokeExportResult(
      json: json,
      strokeCount: encodedStrokes.count,
      pointCount: totalPoints,
      byteLength: data.count,
      serializeMs: elapsedMs
    )
  }

  static func importDrawing(from json: String) -> BoardSpikeStrokeImportResult {
    let start = CACurrentMediaTime()
    guard let data = json.data(using: .utf8),
          let document = try? JSONDecoder().decode(BoardSpikeStrokeDocumentDTO.self, from: data)
    else {
      return BoardSpikeStrokeImportResult(
        drawing: PKDrawing(),
        strokeCount: 0,
        pointCount: 0,
        deserializeMs: (CACurrentMediaTime() - start) * 1000.0
      )
    }

    var rebuiltStrokes: [PKStroke] = []
    rebuiltStrokes.reserveCapacity(document.strokes.count)
    var totalPoints = 0

    for dto in document.strokes {
      guard !dto.points.isEmpty else { continue }
      var controlPoints: [PKStrokePoint] = []
      controlPoints.reserveCapacity(dto.points.count)
      for pt in dto.points {
        if #available(iOS 17.0, *), let secScale = pt.secondaryScale {
          controlPoints.append(
            PKStrokePoint(
              location: CGPoint(x: finite(pt.x), y: finite(pt.y)),
              timeOffset: max(0, finite(pt.timeOffset)),
              size: CGSize(
                width: max(0.1, finite(pt.width, fallback: 1)),
                height: max(0.1, finite(pt.height, fallback: 1))
              ),
              opacity: CGFloat(clamp01(pt.opacity)),
              force: CGFloat(max(0, finite(pt.force))),
              azimuth: CGFloat(finite(pt.azimuth)),
              altitude: CGFloat(finite(pt.altitude, fallback: Double.pi * 0.5)),
              secondaryScale: CGFloat(max(0, finite(secScale, fallback: 1.0)))
            )
          )
        } else {
          controlPoints.append(
            PKStrokePoint(
              location: CGPoint(x: finite(pt.x), y: finite(pt.y)),
              timeOffset: max(0, finite(pt.timeOffset)),
              size: CGSize(
                width: max(0.1, finite(pt.width, fallback: 1)),
                height: max(0.1, finite(pt.height, fallback: 1))
              ),
              opacity: CGFloat(clamp01(pt.opacity)),
              force: CGFloat(max(0, finite(pt.force))),
              azimuth: CGFloat(finite(pt.azimuth)),
              altitude: CGFloat(finite(pt.altitude, fallback: Double.pi * 0.5))
            )
          )
        }
      }
      totalPoints += controlPoints.count
      let ink = PKInk(
        decodeInkType(dto.inkType),
        color: UIColor(
          red: CGFloat(clamp01(dto.color.r)),
          green: CGFloat(clamp01(dto.color.g)),
          blue: CGFloat(clamp01(dto.color.b)),
          alpha: CGFloat(clamp01(dto.color.a))
        )
      )
      let path = PKStrokePath(
        controlPoints: controlPoints,
        creationDate: Date(timeIntervalSince1970: finite(dto.creationTime))
      )
      let transform: CGAffineTransform
      if dto.transform.count == 6 {
        transform = CGAffineTransform(
          a: CGFloat(finite(dto.transform[0], fallback: 1)),
          b: CGFloat(finite(dto.transform[1], fallback: 0)),
          c: CGFloat(finite(dto.transform[2], fallback: 0)),
          d: CGFloat(finite(dto.transform[3], fallback: 1)),
          tx: CGFloat(finite(dto.transform[4], fallback: 0)),
          ty: CGFloat(finite(dto.transform[5], fallback: 0))
        )
      } else {
        transform = .identity
      }
      let mask = decodeMask(dto.mask)
      if let randomSeed = dto.randomSeed {
        rebuiltStrokes.append(
          PKStroke(ink: ink, path: path, transform: transform, mask: mask, randomSeed: randomSeed)
        )
      } else {
        rebuiltStrokes.append(
          PKStroke(ink: ink, path: path, transform: transform, mask: mask)
        )
      }
    }

    let drawing = PKDrawing(strokes: rebuiltStrokes)
    let elapsedMs = (CACurrentMediaTime() - start) * 1000.0
    return BoardSpikeStrokeImportResult(
      drawing: drawing,
      strokeCount: rebuiltStrokes.count,
      pointCount: totalPoints,
      deserializeMs: elapsedMs
    )
  }
}

// MARK: - Board Element DTO & Views (Boundary 8)

struct BoardSpikeElementDTO: Codable {
  let id: String
  let kind: String // "sticker" | "text"
  let x: Double
  let y: Double
  let width: Double
  let height: Double
  let title: String
  let text: String
  let sourceLabel: String
}

/// Dark slate-green blackboard texture rendered with CoreGraphics.
private final class BoardSpikeBlackboardBackgroundView: UIView {
  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = true
    backgroundColor = UIColor(red: 0.082, green: 0.145, blue: 0.118, alpha: 1.0)
  }

  required init?(coder: NSCoder) { nil }

  override func draw(_ rect: CGRect) {
    guard let ctx = UIGraphicsGetCurrentContext() else { return }
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    let colors = [
      UIColor(red: 0.106, green: 0.184, blue: 0.149, alpha: 1.0).cgColor,
      UIColor(red: 0.071, green: 0.125, blue: 0.102, alpha: 1.0).cgColor,
      UIColor(red: 0.055, green: 0.098, blue: 0.082, alpha: 1.0).cgColor,
    ] as CFArray
    if let gradient = CGGradient(colorsSpace: colorSpace, colors: colors, locations: [0.0, 0.55, 1.0]) {
      let center = CGPoint(x: bounds.midX, y: bounds.midY)
      let radius = max(bounds.width, bounds.height) * 0.65
      ctx.drawRadialGradient(
        gradient,
        startCenter: center,
        startRadius: 20,
        endCenter: center,
        endRadius: radius,
        options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
      )
    }

    // Subtle chalk-dust grid guides (very faint) so pan/zoom motion is immediately perceptible.
    ctx.setStrokeColor(UIColor(white: 1.0, alpha: 0.045).cgColor)
    ctx.setLineWidth(1.0)
    let step: CGFloat = 120
    var x: CGFloat = step
    while x < bounds.width {
      ctx.move(to: CGPoint(x: x, y: 0))
      ctx.addLine(to: CGPoint(x: x, y: bounds.height))
      x += step
    }
    var y: CGFloat = step
    while y < bounds.height {
      ctx.move(to: CGPoint(x: 0, y: y))
      ctx.addLine(to: CGPoint(x: bounds.width, y: y))
      y += step
    }
    ctx.strokePath()
  }
}

private class BoardSpikeElementContainerView: UIView {
  let elementId: String
  let elementKind: String
  /// Inner visual wrapper receives the subtle drag scale feedback so the outer
  /// container always preserves `transform == .identity` (no frame/center drift).
  let visualContentView = UIView()

  init(id: String, kind: String, frame: CGRect) {
    self.elementId = id
    self.elementKind = kind
    super.init(frame: frame)
    backgroundColor = .clear
    clipsToBounds = false

    visualContentView.frame = bounds
    visualContentView.layer.cornerRadius = 12
    visualContentView.layer.borderWidth = 1.5
    visualContentView.layer.borderColor = UIColor(white: 1.0, alpha: 0.22).cgColor
    visualContentView.clipsToBounds = true
    addSubview(visualContentView)
  }

  required init?(coder: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    visualContentView.bounds = bounds
    visualContentView.center = CGPoint(x: bounds.midX, y: bounds.midY)
  }

  func setVisualState(selected: Bool, dragging: Bool) {
    if dragging {
      visualContentView.layer.borderColor = UIColor(red: 0.929, green: 0.820, blue: 0.604, alpha: 1.0).cgColor
      visualContentView.layer.borderWidth = 2.5
      visualContentView.transform = CGAffineTransform(scaleX: 1.03, y: 1.03)
      visualContentView.alpha = 0.94
    } else if selected {
      visualContentView.layer.borderColor = UIColor(red: 0.929, green: 0.820, blue: 0.604, alpha: 0.95).cgColor
      visualContentView.layer.borderWidth = 2.2
      visualContentView.transform = .identity
      visualContentView.alpha = 1.0
    } else {
      visualContentView.layer.borderColor = UIColor(white: 1.0, alpha: 0.22).cgColor
      visualContentView.layer.borderWidth = 1.5
      visualContentView.transform = .identity
      visualContentView.alpha = 1.0
    }
  }
}

private final class BoardSpikeStickerView: BoardSpikeElementContainerView {
  private let imageView = UIImageView()
  private let badgeLabel = UILabel()

  init(dto: BoardSpikeElementDTO) {
    super.init(
      id: dto.id,
      kind: "sticker",
      frame: CGRect(x: dto.x, y: dto.y, width: dto.width, height: dto.height)
    )
    visualContentView.backgroundColor = UIColor(red: 0.145, green: 0.192, blue: 0.168, alpha: 0.95)
    imageView.contentMode = .scaleAspectFill
    imageView.clipsToBounds = true
    imageView.image = Self.renderSampleStickerImage(
      size: CGSize(width: max(120, dto.width), height: max(90, dto.height)),
      title: dto.title,
      body: dto.text
    )
    visualContentView.addSubview(imageView)

    badgeLabel.font = UIFont.systemFont(ofSize: 11, weight: .medium)
    badgeLabel.textColor = UIColor(red: 0.929, green: 0.820, blue: 0.604, alpha: 0.95)
    badgeLabel.backgroundColor = UIColor(red: 0.05, green: 0.08, blue: 0.07, alpha: 0.78)
    badgeLabel.layer.cornerRadius = 6
    badgeLabel.clipsToBounds = true
    badgeLabel.text = "  \(dto.sourceLabel.isEmpty ? "示例贴图" : dto.sourceLabel)  "
    visualContentView.addSubview(badgeLabel)
  }

  required init?(coder: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    let innerBounds = visualContentView.bounds
    imageView.frame = innerBounds
    badgeLabel.sizeToFit()
    let badgeH: CGFloat = 22
    let badgeW = min(innerBounds.width - 16, badgeLabel.bounds.width + 8)
    badgeLabel.frame = CGRect(x: 8, y: innerBounds.height - badgeH - 8, width: badgeW, height: badgeH)
  }

  private static func renderSampleStickerImage(size: CGSize, title: String, body: String) -> UIImage {
    let renderer = UIGraphicsImageRenderer(size: size)
    return renderer.image { ctx in
      let rect = CGRect(origin: .zero, size: size)
      UIColor(red: 0.96, green: 0.94, blue: 0.89, alpha: 1.0).setFill()
      ctx.fill(rect)

      UIColor(red: 0.13, green: 0.22, blue: 0.18, alpha: 0.12).setStroke()
      let border = UIBezierPath(rect: rect.insetBy(dx: 8, dy: 8))
      border.lineWidth = 1.5
      border.stroke()

      let titleAttrs: [NSAttributedString.Key: Any] = [
        .font: UIFont.boldSystemFont(ofSize: 16),
        .foregroundColor: UIColor(red: 0.12, green: 0.16, blue: 0.14, alpha: 1.0),
      ]
      let bodyAttrs: [NSAttributedString.Key: Any] = [
        .font: UIFont.systemFont(ofSize: 13),
        .foregroundColor: UIColor(red: 0.24, green: 0.28, blue: 0.26, alpha: 1.0),
      ]
      NSString(string: title).draw(
        in: CGRect(x: 16, y: 16, width: size.width - 32, height: 24),
        withAttributes: titleAttrs
      )
      NSString(string: body).draw(
        in: CGRect(x: 16, y: 46, width: size.width - 32, height: max(24, size.height - 82)),
        withAttributes: bodyAttrs
      )
    }
  }
}

private final class BoardSpikeTextBoxView: BoardSpikeElementContainerView, UITextViewDelegate {
  let textView = UITextView()
  private let headerLabel = UILabel()
  var onTextCommitted: ((String, String) -> Void)?

  init(dto: BoardSpikeElementDTO) {
    super.init(
      id: dto.id,
      kind: "text",
      frame: CGRect(x: dto.x, y: dto.y, width: dto.width, height: dto.height)
    )
    visualContentView.backgroundColor = UIColor(red: 0.08, green: 0.13, blue: 0.11, alpha: 0.88)

    headerLabel.font = UIFont.systemFont(ofSize: 11, weight: .semibold)
    headerLabel.textColor = UIColor(red: 0.929, green: 0.820, blue: 0.604, alpha: 0.9)
    headerLabel.text = dto.title.isEmpty ? "文字框（双击编辑 / 长按 0.5 秒拖动）" : dto.title
    visualContentView.addSubview(headerLabel)

    textView.backgroundColor = .clear
    textView.textColor = UIColor(white: 0.95, alpha: 1.0)
    textView.font = UIFont.systemFont(ofSize: 15, weight: .regular)
    textView.text = dto.text
    textView.isScrollEnabled = true
    textView.isEditable = true
    textView.delegate = self
    textView.isUserInteractionEnabled = false // Enabled only during active finger double-tap editing
    visualContentView.addSubview(textView)
  }

  required init?(coder: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    let innerBounds = visualContentView.bounds
    headerLabel.frame = CGRect(x: 10, y: 6, width: innerBounds.width - 20, height: 18)
    textView.frame = CGRect(x: 6, y: 26, width: innerBounds.width - 12, height: max(20, innerBounds.height - 32))
  }

  func beginEditing() {
    textView.isUserInteractionEnabled = true
    textView.becomeFirstResponder()
  }

  func endEditingIfNeeded() {
    if textView.isFirstResponder {
      textView.resignFirstResponder()
    }
    textView.isUserInteractionEnabled = false
  }

  func textViewDidEndEditing(_ textView: UITextView) {
    textView.isUserInteractionEnabled = false
    onTextCommitted?(elementId, textView.text ?? "")
  }
}

// MARK: - Dedicated Spike Manager (isolated from reader PencilCanvasManager)

final class BoardSpikeCanvasManager {
  static let shared = BoardSpikeCanvasManager()

  private var viewsById: [String: WeakBoardSpikeRef] = [:]
  private let toolPicker = PKToolPicker()
  private weak var focusedView: BoardSpikeCanvasView?

  private struct WeakBoardSpikeRef {
    weak var view: BoardSpikeCanvasView?
  }

  func register(_ view: BoardSpikeCanvasView, instanceId: String) {
    viewsById = viewsById.filter { $0.value.view != nil }
    viewsById[instanceId] = WeakBoardSpikeRef(view: view)
  }

  func unregister(_ view: BoardSpikeCanvasView, instanceId: String) {
    if viewsById[instanceId]?.view === view {
      viewsById.removeValue(forKey: instanceId)
    }
    if focusedView === view {
      toolPicker.setVisible(false, forFirstResponder: view.canvasView)
      toolPicker.removeObserver(view.canvasView)
      focusedView = nil
    }
  }

  func view(for instanceId: String?) -> BoardSpikeCanvasView? {
    let key = (instanceId?.isEmpty == false) ? instanceId! : "primary"
    return viewsById[key]?.view
  }

  func setToolPickerVisible(_ visible: Bool, for view: BoardSpikeCanvasView) {
    guard !view.isReadOnly else { return }
    if visible {
      if let prev = focusedView, prev !== view {
        toolPicker.setVisible(false, forFirstResponder: prev.canvasView)
        toolPicker.removeObserver(prev.canvasView)
      }
      focusedView = view
      toolPicker.addObserver(view.canvasView)
      toolPicker.setVisible(true, forFirstResponder: view.canvasView)
      view.canvasView.becomeFirstResponder()
    } else if focusedView === view || focusedView == nil {
      toolPicker.setVisible(false, forFirstResponder: view.canvasView)
      toolPicker.removeObserver(view.canvasView)
      if focusedView === view { focusedView = nil }
    }
  }
}

// MARK: - Main Native Spike View

final class BoardSpikeCanvasView: ExpoView, UIScrollViewDelegate, PKCanvasViewDelegate, UIGestureRecognizerDelegate {
  private let boardSize = CGSize(width: 2400, height: 1600)

  private let scrollView = UIScrollView()
  private let contentContainer = UIView()
  private let backgroundLayerView = BoardSpikeBlackboardBackgroundView()
  private let elementsLayer = UIView()
  let canvasView = BoardSpikePKCanvasView()

  private let elementLongPressDrag = UILongPressGestureRecognizer()
  private let elementSingleTap = UITapGestureRecognizer()
  private let elementDoubleTap = UITapGestureRecognizer()
  private let elementFingerTracker = BoardSpikeElementFingerTrackerGestureRecognizer()

  private var elementViewsById: [String: BoardSpikeElementContainerView] = [:]
  private var activeDraggingView: BoardSpikeElementContainerView?
  private weak var editingTextBox: BoardSpikeTextBoxView?
  private var dragStartOrigin: CGPoint = .zero
  private var dragStartTouchInContainer: CGPoint = .zero
  private var selectedElementId: String = ""
  private var lastElementsJson: String = ""

  private var isApplyingExternalDrawing = false
  private var isSyncingViewport = false
  private var drawingBeforeStroke: PKDrawing?
  private var committedDrawing = PKDrawing()
  private var toolActive = false
  private var hasCenteredInitialViewport = false

  // Props staged by Expo Modules
  var nextInstanceId: String = "primary"
  var nextAllowFingerDrawing: Bool = false
  var nextShowToolPicker: Bool = true
  var nextReadOnly: Bool = false
  var nextElementsJson: String = "[]"
  var nextSelectedElementId: String = ""

  private(set) var instanceId: String = ""
  private(set) var isReadOnly: Bool = false
  private var allowFingerDrawing: Bool = false
  private var showToolPicker: Bool = false

  // Events exported to React Native
  let onReady = EventDispatcher()
  let onDrawingCommitted = EventDispatcher()
  let onElementMoved = EventDispatcher()
  let onElementSelected = EventDispatcher()
  let onElementTextChanged = EventDispatcher()
  let onSystemUndoRedo = EventDispatcher()
  let onTouchTelemetry = EventDispatcher()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = UIColor(red: 0.055, green: 0.098, blue: 0.082, alpha: 1.0)
    setupHierarchy()
    setupGestures()
    setupUndoBridge()
  }

  deinit {
    if !instanceId.isEmpty {
      BoardSpikeCanvasManager.shared.unregister(self, instanceId: instanceId)
    }
  }

  override var undoManager: UndoManager? {
    canvasView.bridgedUndoManager
  }

  private func setupHierarchy() {
    scrollView.delegate = self
    scrollView.minimumZoomScale = 0.45
    scrollView.maximumZoomScale = 3.0
    scrollView.bouncesZoom = true
    scrollView.showsHorizontalScrollIndicator = true
    scrollView.showsVerticalScrollIndicator = true
    scrollView.delaysContentTouches = false
    scrollView.canCancelContentTouches = true
    scrollView.backgroundColor = backgroundColor
    addSubview(scrollView)

    contentContainer.frame = CGRect(origin: .zero, size: boardSize)
    scrollView.addSubview(contentContainer)
    scrollView.contentSize = boardSize

    // Layer 1 (Bottom): Blackboard dark-green texture
    backgroundLayerView.frame = contentContainer.bounds
    contentContainer.addSubview(backgroundLayerView)

    // Layer 2 (Middle): Stickers (UIImageView) & TextBoxes (UITextView), scaling with contentContainer
    elementsLayer.frame = contentContainer.bounds
    elementsLayer.backgroundColor = .clear
    contentContainer.addSubview(elementsLayer)

    // Layer 3 (Top): Native PKCanvasView so ink always renders on top of stickers/text boxes
    canvasView.frame = contentContainer.bounds
    canvasView.overrideUserInterfaceStyle = .dark
    canvasView.backgroundColor = .clear
    canvasView.isOpaque = false
    canvasView.isScrollEnabled = false
    canvasView.drawingPolicy = .pencilOnly
    canvasView.delegate = self
    canvasView.tool = PKInkingTool(.pen, color: UIColor(white: 0.96, alpha: 1.0), width: 4.5)
    contentContainer.addSubview(canvasView)
  }

  private func setupGestures() {
    let fingerOnly: [NSNumber] = [UITouch.TouchType.direct.rawValue as NSNumber]

    // Scroll & zoom respond ONLY to fingers, never Apple Pencil.
    scrollView.panGestureRecognizer.allowedTouchTypes = fingerOnly
    scrollView.pinchGestureRecognizer?.allowedTouchTypes = fingerOnly

    // Track active finger touches landing on elements so finger drawing never inks on elements
    // while Apple Pencil continues to draw uninterrupted.
    elementFingerTracker.isTouchOnElement = { [weak self] touch in
      guard let self else { return false }
      let ptInElements = touch.location(in: self.elementsLayer)
      return self.hitTestElement(at: ptInElements) != nil
    }
    elementFingerTracker.onActiveTouchesChanged = { [weak self] in
      self?.updateDrawingPolicy()
    }
    elementFingerTracker.delegate = self
    addGestureRecognizer(elementFingerTracker)

    // Boundary 8: Long press (~0.5s) on sticker/text box with finger enters drag mode.
    elementLongPressDrag.minimumPressDuration = 0.5
    elementLongPressDrag.allowableMovement = 12
    elementLongPressDrag.allowedTouchTypes = fingerOnly
    elementLongPressDrag.cancelsTouchesInView = false
    elementLongPressDrag.delegate = self
    elementLongPressDrag.addTarget(self, action: #selector(handleElementLongPressDrag(_:)))
    scrollView.addGestureRecognizer(elementLongPressDrag)

    // Finger tap selects an element; double-tap focuses UITextView for typing/Scribble.
    elementSingleTap.numberOfTapsRequired = 1
    elementSingleTap.allowedTouchTypes = fingerOnly
    elementSingleTap.cancelsTouchesInView = false
    elementSingleTap.delegate = self
    elementSingleTap.addTarget(self, action: #selector(handleElementSingleTap(_:)))
    scrollView.addGestureRecognizer(elementSingleTap)

    elementDoubleTap.numberOfTapsRequired = 2
    elementDoubleTap.allowedTouchTypes = fingerOnly
    elementDoubleTap.cancelsTouchesInView = false
    elementDoubleTap.delegate = self
    elementDoubleTap.addTarget(self, action: #selector(handleElementDoubleTap(_:)))
    scrollView.addGestureRecognizer(elementDoubleTap)

    elementSingleTap.require(toFail: elementDoubleTap)
  }

  private func setupUndoBridge() {
    canvasView.bridgedUndoManager.onRequestUndo = { [weak self] source in
      self?.onSystemUndoRedo(["direction": "undo", "source": source])
    }
    canvasView.bridgedUndoManager.onRequestRedo = { [weak self] source in
      self?.onSystemUndoRedo(["direction": "redo", "source": source])
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    scrollView.frame = bounds
    if !hasCenteredInitialViewport && bounds.width > 10 && bounds.height > 10 {
      hasCenteredInitialViewport = true
      resetViewport(animated: false)
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      if !instanceId.isEmpty {
        registerAndNotifyReady()
      }
    } else {
      elementFingerTracker.clearActiveTouches()
      if !instanceId.isEmpty {
        BoardSpikeCanvasManager.shared.unregister(self, instanceId: instanceId)
      }
    }
  }

  private func registerAndNotifyReady() {
    guard window != nil, !instanceId.isEmpty else { return }
    BoardSpikeCanvasManager.shared.register(self, instanceId: instanceId)
    let currentId = instanceId
    DispatchQueue.main.async { [weak self] in
      guard let self, self.window != nil, self.instanceId == currentId else { return }
      self.syncFromPrimaryIfCompare()
      self.onReady(["instanceId": currentId])
      if !self.isReadOnly && self.showToolPicker && self.editingTextBox == nil {
        BoardSpikeCanvasManager.shared.setToolPickerVisible(true, for: self)
      }
    }
  }

  func commitProps() {
    let resolvedId = nextInstanceId.isEmpty ? "primary" : nextInstanceId
    if resolvedId != instanceId {
      if !instanceId.isEmpty {
        BoardSpikeCanvasManager.shared.unregister(self, instanceId: instanceId)
      }
      instanceId = resolvedId
      if window != nil {
        registerAndNotifyReady()
      }
    }

    isReadOnly = nextReadOnly
    allowFingerDrawing = !isReadOnly && nextAllowFingerDrawing

    let canvasInteractive = !isReadOnly && editingTextBox == nil
    canvasView.isUserInteractionEnabled = canvasInteractive
    canvasView.drawingGestureRecognizer.isEnabled = canvasInteractive
    elementFingerTracker.isEnabled = !isReadOnly
    updateDrawingPolicy()

    // Finger default pans canvas with 1 finger; when finger drawing is on, require 2 fingers to pan.
    scrollView.panGestureRecognizer.minimumNumberOfTouches = allowFingerDrawing ? 2 : 1
    elementLongPressDrag.isEnabled = !isReadOnly
    elementSingleTap.isEnabled = !isReadOnly
    elementDoubleTap.isEnabled = !isReadOnly

    if nextElementsJson != lastElementsJson {
      lastElementsJson = nextElementsJson
      applyElementsJson(nextElementsJson)
    }

    if nextSelectedElementId != selectedElementId {
      selectedElementId = nextSelectedElementId
      refreshElementVisualStates()
    }

    let wantsPicker = !isReadOnly && nextShowToolPicker
    if wantsPicker != showToolPicker {
      showToolPicker = wantsPicker
      if window != nil {
        BoardSpikeCanvasManager.shared.setToolPickerVisible(wantsPicker, for: self)
      }
    }
  }

  // MARK: - Elements Rendering & Selection

  func applyElementsJson(_ json: String) {
    guard let data = json.data(using: .utf8),
          let items = try? JSONDecoder().decode([BoardSpikeElementDTO].self, from: data)
    else {
      return
    }

    let incomingIds = Set(items.map(\.id))
    for (existingId, view) in elementViewsById where !incomingIds.contains(existingId) {
      if let textBox = view as? BoardSpikeTextBoxView {
        textBox.onTextCommitted = nil
        textBox.endEditingIfNeeded()
        if editingTextBox === textBox {
          finishEditingTextBox(textBox, committedText: nil)
        }
      }
      view.removeFromSuperview()
      elementViewsById.removeValue(forKey: existingId)
    }

    for dto in items {
      if let existing = elementViewsById[dto.id] {
        if activeDraggingView !== existing {
          existing.bounds = CGRect(origin: .zero, size: CGSize(width: dto.width, height: dto.height))
          existing.center = CGPoint(x: dto.x + dto.width * 0.5, y: dto.y + dto.height * 0.5)
        }
        if let textBox = existing as? BoardSpikeTextBoxView, !textBox.textView.isFirstResponder {
          textBox.textView.text = dto.text
        }
      } else {
        let created: BoardSpikeElementContainerView
        if dto.kind == "text" {
          let box = BoardSpikeTextBoxView(dto: dto)
          box.onTextCommitted = { [weak self, weak box] _, text in
            guard let self, let box else { return }
            self.finishEditingTextBox(box, committedText: text)
          }
          created = box
        } else {
          created = BoardSpikeStickerView(dto: dto)
        }
        elementsLayer.addSubview(created)
        elementViewsById[dto.id] = created
      }
    }
    refreshElementVisualStates()
  }

  private func refreshElementVisualStates() {
    for (id, view) in elementViewsById {
      view.setVisualState(selected: id == selectedElementId, dragging: view === activeDraggingView)
    }
  }

  private func hitTestElement(at pointInElementsLayer: CGPoint) -> BoardSpikeElementContainerView? {
    for subview in elementsLayer.subviews.reversed() {
      guard let element = subview as? BoardSpikeElementContainerView else { continue }
      if element.frame.contains(pointInElementsLayer) {
        return element
      }
    }
    return nil
  }

  private func updateDrawingPolicy() {
    let shouldAllowFinger = allowFingerDrawing
      && !isReadOnly
      && editingTextBox == nil
      && !elementFingerTracker.hasActiveElementFingers
    let targetPolicy: PKCanvasViewDrawingPolicy = shouldAllowFinger ? .anyInput : .pencilOnly
    if canvasView.drawingPolicy != targetPolicy {
      canvasView.drawingPolicy = targetPolicy
    }
  }

  private func beginEditingTextBox(_ textBox: BoardSpikeTextBoxView) {
    if let previous = editingTextBox, previous !== textBox {
      previous.endEditingIfNeeded()
    }
    editingTextBox = textBox
    elementsLayer.bringSubviewToFront(textBox)
    // Temporarily disable top PKCanvasView hit-testing so fingers can move the
    // cursor/selection and Apple Pencil can use system Scribble inside UITextView.
    canvasView.isUserInteractionEnabled = false
    canvasView.drawingGestureRecognizer.isEnabled = false
    updateDrawingPolicy()
    textBox.beginEditing()
  }

  private func finishEditingTextBox(_ textBox: BoardSpikeTextBoxView, committedText: String?) {
    if editingTextBox === textBox {
      editingTextBox = nil
    }
    canvasView.isUserInteractionEnabled = !isReadOnly
    canvasView.drawingGestureRecognizer.isEnabled = !isReadOnly
    updateDrawingPolicy()
    if let committedText {
      onElementTextChanged(["id": textBox.elementId, "text": committedText])
    }
    if !isReadOnly {
      canvasView.becomeFirstResponder()
    }
  }

  private func endAllTextEditing() {
    for view in elementViewsById.values {
      (view as? BoardSpikeTextBoxView)?.endEditingIfNeeded()
    }
    editingTextBox = nil
    canvasView.isUserInteractionEnabled = !isReadOnly
    canvasView.drawingGestureRecognizer.isEnabled = !isReadOnly
    updateDrawingPolicy()
    if !isReadOnly {
      canvasView.becomeFirstResponder()
    }
  }

  // MARK: - Gesture Handlers (Boundary 8)

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    // Apple Pencil NEVER triggers scroll, tap, or element drag — it always draws on PKCanvasView.
    if gestureRecognizer !== canvasView.drawingGestureRecognizer && touch.type == .pencil {
      return false
    }
    return true
  }

  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    if gestureRecognizer === elementLongPressDrag {
      let pt = gestureRecognizer.location(in: elementsLayer)
      return hitTestElement(at: pt) != nil
    }
    return super.gestureRecognizerShouldBegin(gestureRecognizer)
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    if gestureRecognizer === elementFingerTracker || otherGestureRecognizer === elementFingerTracker {
      return true
    }
    // Allow Apple Pencil drawing on PKCanvasView simultaneously while a finger drags an element!
    if (gestureRecognizer === elementLongPressDrag && otherGestureRecognizer === canvasView.drawingGestureRecognizer) ||
       (gestureRecognizer === canvasView.drawingGestureRecognizer && otherGestureRecognizer === elementLongPressDrag) {
      return true
    }
    return false
  }

  @objc private func handleElementLongPressDrag(_ gesture: UILongPressGestureRecognizer) {
    let pointInContainer = gesture.location(in: contentContainer)
    switch gesture.state {
    case .began:
      guard let target = hitTestElement(at: gesture.location(in: elementsLayer)) else { return }
      endAllTextEditing()
      activeDraggingView = target
      selectedElementId = target.elementId
      dragStartOrigin = CGPoint(
        x: target.center.x - target.bounds.width * 0.5,
        y: target.center.y - target.bounds.height * 0.5
      )
      dragStartTouchInContainer = pointInContainer
      elementsLayer.bringSubviewToFront(target)
      scrollView.isScrollEnabled = false
      refreshElementVisualStates()
      UIImpactFeedbackGenerator(style: .medium).impactOccurred()
      onElementSelected(["id": target.elementId])
      onTouchTelemetry(["event": "finger_drag_began", "elementId": target.elementId])

    case .changed:
      guard let target = activeDraggingView else { return }
      let dx = pointInContainer.x - dragStartTouchInContainer.x
      let dy = pointInContainer.y - dragStartTouchInContainer.y
      let clampedX = min(max(0, dragStartOrigin.x + dx), boardSize.width - target.bounds.width)
      let clampedY = min(max(0, dragStartOrigin.y + dy), boardSize.height - target.bounds.height)
      target.center = CGPoint(
        x: clampedX + target.bounds.width * 0.5,
        y: clampedY + target.bounds.height * 0.5
      )

    case .ended, .cancelled, .failed:
      guard let target = activeDraggingView else {
        scrollView.isScrollEnabled = true
        return
      }
      let finalOrigin = CGPoint(
        x: target.center.x - target.bounds.width * 0.5,
        y: target.center.y - target.bounds.height * 0.5
      )
      let fromOrigin = dragStartOrigin
      activeDraggingView = nil
      scrollView.isScrollEnabled = true
      refreshElementVisualStates()
      if gesture.state == .ended,
         hypot(finalOrigin.x - fromOrigin.x, finalOrigin.y - fromOrigin.y) > 1.0 {
        onElementMoved([
          "id": target.elementId,
          "fromX": Double(fromOrigin.x),
          "fromY": Double(fromOrigin.y),
          "toX": Double(finalOrigin.x),
          "toY": Double(finalOrigin.y),
        ])
        onTouchTelemetry(["event": "finger_drag_ended", "elementId": target.elementId])
      } else {
        target.center = CGPoint(
          x: fromOrigin.x + target.bounds.width * 0.5,
          y: fromOrigin.y + target.bounds.height * 0.5
        )
      }

    default:
      break
    }
  }

  @objc private func handleElementSingleTap(_ gesture: UITapGestureRecognizer) {
    let pt = gesture.location(in: elementsLayer)
    if let hit = hitTestElement(at: pt) {
      if selectedElementId != hit.elementId {
        endAllTextEditing()
        selectedElementId = hit.elementId
        refreshElementVisualStates()
        onElementSelected(["id": hit.elementId])
      }
    } else if !selectedElementId.isEmpty {
      endAllTextEditing()
      selectedElementId = ""
      refreshElementVisualStates()
      onElementSelected(["id": ""])
    } else {
      endAllTextEditing()
    }
  }

  @objc private func handleElementDoubleTap(_ gesture: UITapGestureRecognizer) {
    let pt = gesture.location(in: elementsLayer)
    if let textBox = hitTestElement(at: pt) as? BoardSpikeTextBoxView {
      selectedElementId = textBox.elementId
      refreshElementVisualStates()
      onElementSelected(["id": textBox.elementId])
      beginEditingTextBox(textBox)
    }
  }

  // MARK: - UIScrollViewDelegate

  func viewForZooming(in scrollView: UIScrollView) -> UIView? {
    contentContainer
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    syncCompareViewportIfPrimary()
  }

  func scrollViewDidZoom(_ scrollView: UIScrollView) {
    let offsetX = max(0, (scrollView.bounds.width - contentContainer.frame.width) * 0.5)
    let offsetY = max(0, (scrollView.bounds.height - contentContainer.frame.height) * 0.5)
    contentContainer.frame.origin = CGPoint(x: offsetX, y: offsetY)
    syncCompareViewportIfPrimary()
  }

  func syncViewport(zoomScale: CGFloat, contentOffset: CGPoint) {
    guard !isSyncingViewport else { return }
    isSyncingViewport = true
    defer { isSyncingViewport = false }
    let clampedZoom = min(max(zoomScale, scrollView.minimumZoomScale), scrollView.maximumZoomScale)
    if abs(scrollView.zoomScale - clampedZoom) > 0.0001 {
      scrollView.setZoomScale(clampedZoom, animated: false)
    }
    scrollView.setContentOffset(contentOffset, animated: false)
  }

  private func syncCompareViewportIfPrimary() {
    guard instanceId == "primary", !isSyncingViewport else { return }
    BoardSpikeCanvasManager.shared.view(for: "compare")?.syncViewport(
      zoomScale: scrollView.zoomScale,
      contentOffset: scrollView.contentOffset
    )
  }

  private func syncFromPrimaryIfCompare() {
    guard instanceId == "compare",
          let primary = BoardSpikeCanvasManager.shared.view(for: "primary")
    else { return }
    syncViewport(zoomScale: primary.scrollView.zoomScale, contentOffset: primary.scrollView.contentOffset)
  }

  func resetViewport(animated: Bool) {
    scrollView.setZoomScale(1.0, animated: animated)
    let targetX = max(0, (boardSize.width - scrollView.bounds.width) * 0.5)
    let targetY = max(0, (boardSize.height - scrollView.bounds.height) * 0.5)
    scrollView.setContentOffset(CGPoint(x: targetX, y: targetY), animated: animated)
  }

  // MARK: - PKCanvasViewDelegate (Boundary 9 & 10)

  func canvasViewDidBeginUsingTool(_ canvasView: PKCanvasView) {
    guard !isReadOnly, !isApplyingExternalDrawing else { return }
    toolActive = true
    drawingBeforeStroke = committedDrawing
    onTouchTelemetry([
      "event": "ink_begin",
      "whileDraggingElement": activeDraggingView != nil,
    ])
  }

  func canvasViewDidEndUsingTool(_ canvasView: PKCanvasView) {
    guard !isReadOnly, toolActive else { return }
    toolActive = false
    DispatchQueue.main.async { [weak self] in
      self?.commitDrawingDeltaIfNeeded()
    }
  }

  func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
    guard !isReadOnly, !isApplyingExternalDrawing, !toolActive else { return }
    commitDrawingDeltaIfNeeded()
  }

  private func commitDrawingDeltaIfNeeded() {
    guard !isReadOnly, !isApplyingExternalDrawing else { return }
    let current = canvasView.drawing
    guard current != committedDrawing else {
      drawingBeforeStroke = nil
      return
    }
    let before = drawingBeforeStroke ?? committedDrawing
    drawingBeforeStroke = nil
    committedDrawing = current

    let beforeExport = BoardSpikeStrokeCodec.exportDrawing(before)
    let afterExport = BoardSpikeStrokeCodec.exportDrawing(current)
    let delta = afterExport.strokeCount - beforeExport.strokeCount
    let actionKind: String
    if canvasView.tool is PKEraserTool {
      actionKind = "erase"
    } else if delta > 0 {
      actionKind = "add"
    } else if delta < 0 {
      actionKind = "erase"
    } else {
      actionKind = "modify"
    }

    onDrawingCommitted([
      "beforeJson": beforeExport.json,
      "afterJson": afterExport.json,
      "actionKind": actionKind,
      "strokeCount": afterExport.strokeCount,
      "pointCount": afterExport.pointCount,
      "byteLength": afterExport.byteLength,
      "serializeMs": afterExport.serializeMs,
    ])
  }

  // MARK: - Imperative Native Operations

  func exportStrokes() -> [String: Any] {
    let exported = BoardSpikeStrokeCodec.exportDrawing(canvasView.drawing)
    return [
      "json": exported.json,
      "strokeCount": exported.strokeCount,
      "pointCount": exported.pointCount,
      "byteLength": exported.byteLength,
      "serializeMs": exported.serializeMs,
    ]
  }

  func applyStrokes(json: String) -> [String: Any] {
    let imported = BoardSpikeStrokeCodec.importDrawing(from: json)
    isApplyingExternalDrawing = true
    canvasView.drawing = imported.drawing
    committedDrawing = canvasView.drawing
    drawingBeforeStroke = nil
    isApplyingExternalDrawing = false
    syncFromPrimaryIfCompare()
    return [
      "applied": true,
      "strokeCount": imported.strokeCount,
      "pointCount": imported.pointCount,
      "deserializeMs": imported.deserializeMs,
    ]
  }

  func roundtripRebuildInPlace() -> [String: Any] {
    let exported = BoardSpikeStrokeCodec.exportDrawing(canvasView.drawing)
    isApplyingExternalDrawing = true
    canvasView.drawing = PKDrawing()
    let imported = BoardSpikeStrokeCodec.importDrawing(from: exported.json)
    canvasView.drawing = imported.drawing
    committedDrawing = canvasView.drawing
    drawingBeforeStroke = nil
    isApplyingExternalDrawing = false
    return [
      "json": exported.json,
      "strokeCount": imported.strokeCount,
      "pointCount": imported.pointCount,
      "byteLength": exported.byteLength,
      "serializeMs": exported.serializeMs,
      "deserializeMs": imported.deserializeMs,
      "totalMs": exported.serializeMs + imported.deserializeMs,
    ]
  }

  func clearCanvasDrawing() {
    isApplyingExternalDrawing = true
    canvasView.drawing = PKDrawing()
    committedDrawing = canvasView.drawing
    drawingBeforeStroke = nil
    isApplyingExternalDrawing = false
  }

  func syncUndoState(canUndo: Bool, canRedo: Bool) {
    canvasView.bridgedUndoManager.syncExternalState(canUndo: canUndo, canRedo: canRedo)
  }
}
