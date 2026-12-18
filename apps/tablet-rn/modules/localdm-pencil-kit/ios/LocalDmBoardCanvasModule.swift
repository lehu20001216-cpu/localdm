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
  let kind: String // "sticker" | "text"
  let x: Double
  let y: Double
  let width: Double
  let height: Double
  let text: String?
  let imageDataUri: String?
  let sourceLabel: String?
  let dimmed: Bool?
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
        return PKInk.InkType(rawValue: raw)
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
      var pts: [LocalDmBoardStrokePointDTO] = []
      pts.reserveCapacity(stroke.path.count)
      for pt in stroke.path {
        pts.append(
          LocalDmBoardStrokePointDTO(
            x: Double(pt.location.x),
            y: Double(pt.location.y),
            timeOffset: pt.timeOffset,
            width: Double(pt.size.width),
            height: Double(pt.size.height),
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
      strokes.append(PKStroke(ink: ink, path: path))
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
  var onTapElement: ((String) -> Void)?

  private var longPressStartOrigin: CGPoint = .zero
  private var longPressStartPoint: CGPoint = .zero

  init(elementId: String, frame: CGRect) {
    self.elementId = elementId
    super.init(frame: frame)
    layer.cornerRadius = 8
    clipsToBounds = true

    // Finger-only long-press (~0.5s) to drag; Apple Pencil always writes on PKCanvasView.
    let longPress = UILongPressGestureRecognizer(target: self, action: #selector(handleLongPress(_:)))
    longPress.minimumPressDuration = 0.5
    longPress.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    longPress.delegate = self
    addGestureRecognizer(longPress)

    let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap(_:)))
    tap.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    tap.delegate = self
    addGestureRecognizer(tap)
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  @objc private func handleLongPress(_ recognizer: UILongPressGestureRecognizer) {
    guard let host = superview else { return }
    let pt = recognizer.location(in: host)
    switch recognizer.state {
    case .began:
      longPressStartOrigin = frame.origin
      longPressStartPoint = pt
      alpha = 0.92
      onLongPressDrag?(elementId, .began, frame.origin)
    case .changed:
      let nextOrigin = CGPoint(
        x: longPressStartOrigin.x + (pt.x - longPressStartPoint.x),
        y: longPressStartOrigin.y + (pt.y - longPressStartPoint.y)
      )
      frame.origin = nextOrigin
      onLongPressDrag?(elementId, .changed, nextOrigin)
    case .ended, .cancelled, .failed:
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

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    return touch.type == .direct
  }
}

// MARK: - Board Canvas Manager

final class LocalDmBoardCanvasManager {
  static let shared = LocalDmBoardCanvasManager()

  private let toolPicker = PKToolPicker()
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
    toolPicker.addObserver(view.canvasView)
    toolPicker.setVisible(visible, forFirstResponder: view.canvasView)
    if visible {
      view.canvasView.becomeFirstResponder()
    } else {
      view.canvasView.resignFirstResponder()
    }
  }
}

// MARK: - Reusable Native Board Canvas View (Personal Board + Shared Board)

public final class LocalDmBoardCanvasView: ExpoView, PKCanvasViewDelegate {
  let onReady = EventDispatcher()
  let onDrawingCommitted = EventDispatcher()
  let onElementMoved = EventDispatcher()
  let onElementSelected = EventDispatcher()
  let onSystemUndoRedo = EventDispatcher()

  var nextInstanceId = "personal"
  var nextAllowFingerDrawing = false
  var nextShowToolPicker = false
  var nextReadOnly = false
  var nextElementsJson = "[]"
  var nextReadOnlyStrokesJson = ""

  private var currentInstanceId = "personal"
  private let contentSize = CGSize(width: 2400, height: 2400)
  private let elementLayer = UIView()
  private let readOnlyCanvasView = PKCanvasView()
  let canvasView = LocalDmBoardPKCanvasView()
  private var elementViews: [String: LocalDmBoardElementView] = [:]
  private var isApplyingProgrammaticDrawing = false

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
    canvasView.delegate = self

    readOnlyCanvasView.backgroundColor = .clear
    readOnlyCanvasView.isOpaque = false
    readOnlyCanvasView.isUserInteractionEnabled = false
    readOnlyCanvasView.frame = CGRect(origin: .zero, size: contentSize)

    elementLayer.backgroundColor = .clear
    elementLayer.frame = CGRect(origin: .zero, size: contentSize)

    canvasView.insertSubview(readOnlyCanvasView, at: 0)
    canvasView.insertSubview(elementLayer, at: 0)
    addSubview(canvasView)

    canvasView.bridgedUndoManager.onUndoRequested = { [weak self] in
      self?.onSystemUndoRedo(["action": "undo"])
    }
    canvasView.bridgedUndoManager.onRedoRequested = { [weak self] in
      self?.onSystemUndoRedo(["action": "redo"])
    }

    LocalDmBoardCanvasManager.shared.register(self, instanceId: currentInstanceId)
    onReady(["instanceId": currentInstanceId])
  }

  deinit {
    LocalDmBoardCanvasManager.shared.unregister(instanceId: currentInstanceId)
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    canvasView.frame = bounds
  }

  func commitProps() {
    if nextInstanceId != currentInstanceId {
      LocalDmBoardCanvasManager.shared.unregister(instanceId: currentInstanceId)
      currentInstanceId = nextInstanceId
      LocalDmBoardCanvasManager.shared.register(self, instanceId: currentInstanceId)
    }
    canvasView.drawingPolicy = nextAllowFingerDrawing ? .anyInput : .pencilOnly
    canvasView.isUserInteractionEnabled = !nextReadOnly
    LocalDmBoardCanvasManager.shared.setToolPickerVisible(nextShowToolPicker && !nextReadOnly, for: self)
    applyElements(json: nextElementsJson)
    if !nextReadOnlyStrokesJson.isEmpty {
      let decoded = LocalDmBoardStrokeCodec.importDrawing(from: nextReadOnlyStrokesJson)
      readOnlyCanvasView.drawing = decoded.drawing
    }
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
        view.backgroundColor = item.kind == "sticker"
          ? UIColor(red: 0.95, green: 0.94, blue: 0.92, alpha: 0.96)
          : UIColor(red: 0.14, green: 0.18, blue: 0.16, alpha: 0.88)
        view.layer.borderWidth = 1
        view.layer.borderColor = UIColor(white: 1, alpha: 0.16).cgColor
        view.onLongPressDrag = { [weak self] id, state, origin in
          if state == .ended {
            self?.onElementMoved(["id": id, "x": Double(origin.x), "y": Double(origin.y)])
          }
        }
        view.onTapElement = { [weak self] id in
          self?.onElementSelected(["id": id])
        }
        elementLayer.addSubview(view)
        elementViews[item.id] = view
      }
      view.alpha = (item.dimmed ?? false) ? 0.22 : 1.0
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
    let target = CGPoint(
      x: max(0, min(contentSize.width - bounds.width, CGFloat(x) - bounds.width * 0.35)),
      y: max(0, min(contentSize.height - bounds.height, CGFloat(y) - bounds.height * 0.35))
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
      Events("onReady", "onDrawingCommitted", "onElementMoved", "onElementSelected", "onSystemUndoRedo")

      Prop("instanceId") { (view: LocalDmBoardCanvasView, v: String?) in view.nextInstanceId = v ?? "personal" }
      Prop("allowFingerDrawing") { (view: LocalDmBoardCanvasView, v: Bool?) in view.nextAllowFingerDrawing = v ?? false }
      Prop("showToolPicker") { (view: LocalDmBoardCanvasView, v: Bool?) in view.nextShowToolPicker = v ?? false }
      Prop("readOnly") { (view: LocalDmBoardCanvasView, v: Bool?) in view.nextReadOnly = v ?? false }
      Prop("elementsJson") { (view: LocalDmBoardCanvasView, v: String?) in view.nextElementsJson = v ?? "[]" }
      Prop("readOnlyStrokesJson") { (view: LocalDmBoardCanvasView, v: String?) in view.nextReadOnlyStrokesJson = v ?? "" }

      OnViewDidUpdateProps { (view: LocalDmBoardCanvasView) in
        view.commitProps()
      }
    }
  }
}
