import PencilKit
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// Keep PencilKit's responder chain isolated; navigation and another canvas must never clear it.
/// Suppress PencilKit's system edit menu (Select All / Insert Space) locally on the drawing canvas only;
/// normal UITextField / UITextView inputs keep full system text selection and paste menus.
final class PageCanvas: PKCanvasView {
  private let localUndo = UndoManager()
  override var undoManager: UndoManager? { localUndo }
  override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool { false }
}

struct InkPage: Hashable {
  let session: String
  let role: String
  let page: String
}

/// App actions store canonical drawings, not view-sized undo invocations.
/// The working set is bounded independently of the persistent drawing cache.
final class PageInkHistory {
  static let shared = PageInkHistory()

  private struct Stack {
    var past: [PKDrawing] = []
    var future: [PKDrawing] = []
  }
  private var stacks: [InkPage: Stack] = [:]
  private var order: [InkPage] = []

  func clear(_ key: InkPage) {
    stacks.removeValue(forKey: key)
    order.removeAll { $0 == key }
  }

  func canUndo(_ key: InkPage) -> Bool {
    !(stacks[key]?.past.isEmpty ?? true)
  }

  func canRedo(_ key: InkPage) -> Bool {
    !(stacks[key]?.future.isEmpty ?? true)
  }

  func historyState(_ key: InkPage) -> (canUndo: Bool, canRedo: Bool) {
    (canUndo(key), canRedo(key))
  }

  func keep(session: String?) {
    for key in order where key.session != session { clear(key) }
  }

  func record(_ before: PKDrawing, for key: InkPage) {
    order.removeAll { $0 == key }
    order.append(key)
    if order.count > 16 { stacks.removeValue(forKey: order.removeFirst()) }
    var stack = stacks[key] ?? Stack()
    if stack.past.count >= 32 { stack.past.removeFirst() }
    stack.past.append(before)
    stack.future.removeAll()
    stacks[key] = stack
  }

  func step(_ key: InkPage, from current: PKDrawing, redo: Bool) -> PKDrawing? {
    guard var stack = stacks[key] else { return nil }
    let target: PKDrawing?
    if redo {
      target = stack.future.popLast()
      if target != nil { stack.past.append(current) }
    } else {
      target = stack.past.popLast()
      if target != nil { stack.future.append(current) }
    }
    stacks[key] = stack
    return target
  }
}

/// Observe contact count without taking ownership away from PencilKit or UIScrollView.
final class PencilContacts: UIGestureRecognizer {
  var changed: ((Int, Bool) -> Void)?
  private var direct: Set<UITouch> = []
  private var pencils: Set<UITouch> = []
  override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool { false }
  override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool { false }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    for touch in touches {
      if touch.type == .pencil { pencils.insert(touch) }
      if touch.type == .direct { direct.insert(touch) }
    }
    changed?(direct.count, !pencils.isEmpty)
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {}

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    direct.subtract(touches)
    pencils.subtract(touches)
    changed?(direct.count, !pencils.isEmpty)
    if direct.isEmpty && pencils.isEmpty { state = .failed }
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    touchesEnded(touches, with: event)
  }

  override func reset() {
    direct.removeAll()
    pencils.removeAll()
    super.reset()
  }
}

/// Preview a line during the hold. Replace only the newly committed ink stroke, never an eraser edit.
final class PencilLineHold {
  private var start: CGPoint?
  private var anchor: CGPoint?
  private var pending: DispatchWorkItem?
  private let guide = CAShapeLayer()
  private(set) var latched = false

  func reset() {
    pending?.cancel()
    pending = nil
    guide.removeFromSuperlayer()
    start = nil
    anchor = nil
    latched = false
  }

  func sample(_ point: CGPoint, on canvas: PKCanvasView) {
    guard let tool = canvas.tool as? PKInkingTool else { return }
    guard let start else {
      self.start = point
      return
    }
    if let anchor, hypot(point.x - anchor.x, point.y - anchor.y) <= 4 { return }
    pending?.cancel()
    self.anchor = point
    guard hypot(point.x - start.x, point.y - start.y) >= 16 else { return }
    let show = DispatchWorkItem { [weak self, weak canvas] in
      guard let self, let canvas, self.start != nil else { return }
      self.latched = true
      let path = UIBezierPath()
      path.move(to: start)
      path.addLine(to: point)
      self.guide.frame = canvas.bounds
      self.guide.strokeColor = tool.color.cgColor
      self.guide.lineWidth = tool.width
      self.guide.lineCap = .round
      self.guide.path = path.cgPath
      canvas.layer.addSublayer(self.guide)
    }
    pending = show
    if latched { show.perform() }
    else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.45, execute: show) }
  }

  static func straightened(_ drawing: PKDrawing, after count: Int) -> PKDrawing {
    var strokes = drawing.strokes
    guard strokes.count == count + 1, let stroke = strokes.last,
          let first = stroke.path.first, let last = stroke.path.last, stroke.path.count > 1 else { return drawing }
    let points = stroke.path.enumerated().map { index, p -> PKStrokePoint in
      let t = CGFloat(index) / CGFloat(stroke.path.count - 1)
      let location = CGPoint(
        x: first.location.x + (last.location.x - first.location.x) * t,
        y: first.location.y + (last.location.y - first.location.y) * t
      )
      return PKStrokePoint(location: location, timeOffset: p.timeOffset, size: p.size,
                           opacity: p.opacity, force: p.force, azimuth: p.azimuth, altitude: p.altitude)
    }
    let path = PKStrokePath(controlPoints: points, creationDate: stroke.path.creationDate)
    strokes[count] = PKStroke(ink: stroke.ink, path: path, transform: stroke.transform, mask: stroke.mask)
    return PKDrawing(strokes: strokes)
  }
}
