import CoreImage
import Flutter
import PencilKit
import UIKit

final class PencilNoteStore {
  static let shared = PencilNoteStore()

  private let fileManager = FileManager.default
  private let ioQueue = DispatchQueue(label: "localdm.pencilkit.store", qos: .utility)

  private var rootDirectory: URL {
    let docs = fileManager.urls(for: .documentDirectory, in: .userDomainMask).first!
    // v2：笔迹按 PencilGeometry.canonicalWidth 存；旧目录里按屏幕坐标存的笔迹不再读取。
    return docs.appendingPathComponent("LocalDmPencilNotes-v2", isDirectory: true)
  }

  private func sanitize(_ raw: String) -> String {
    let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_."))
    let mapped = raw.unicodeScalars.map { allowed.contains($0) ? Character($0) : "_" }
    let joined = String(mapped)
    return joined.isEmpty ? "default" : joined
  }

  func fileURL(sessionKey: String, roleId: String, pageKey: String) -> URL {
    rootDirectory
      .appendingPathComponent(sanitize(sessionKey), isDirectory: true)
      .appendingPathComponent(sanitize(roleId), isDirectory: true)
      .appendingPathComponent("\(sanitize(pageKey)).pkdrawing", isDirectory: false)
  }

  func loadDrawing(sessionKey: String, roleId: String, pageKey: String) -> PKDrawing {
    let url = fileURL(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    guard let data = try? Data(contentsOf: url), !data.isEmpty else {
      return PKDrawing()
    }
    return (try? PKDrawing(data: data)) ?? PKDrawing()
  }

  func saveDrawing(_ drawing: PKDrawing, sessionKey: String, roleId: String, pageKey: String, sync: Bool = false) {
    let data = drawing.dataRepresentation()
    let url = fileURL(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    let work = {
      let dir = url.deletingLastPathComponent()
      try? self.fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
      if drawing.strokes.isEmpty {
        try? self.fileManager.removeItem(at: url)
      } else {
        try? data.write(to: url, options: .atomic)
      }
    }
    if sync {
      ioQueue.sync(execute: work)
    } else {
      ioQueue.async(execute: work)
    }
  }

  func clearPage(sessionKey: String, roleId: String, pageKey: String) {
    let url = fileURL(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    ioQueue.async {
      try? self.fileManager.removeItem(at: url)
    }
  }

  func clearOtherSessions(keeping keepSessionKey: String?) {
    let keepName = keepSessionKey.map { sanitize($0) }
    ioQueue.async {
      guard let entries = try? self.fileManager.contentsOfDirectory(
        at: self.rootDirectory,
        includingPropertiesForKeys: nil,
        options: [.skipsHiddenFiles]
      ) else {
        return
      }
      for entry in entries {
        if let keepName = keepName, entry.lastPathComponent == keepName {
          continue
        }
        try? self.fileManager.removeItem(at: entry)
      }
    }
  }
}

/// 笔迹统一按「原稿宽 = canonicalWidth」的坐标存，显示时按画布实际宽度整体缩放，
/// 页面变大变小（拉草稿面板、转屏、分屏、阅读页与全屏大图之间）笔迹都贴着原稿。
enum PencilGeometry {
  static let canonicalWidth: CGFloat = 1000

  static func scale(forCanvasWidth width: CGFloat) -> CGFloat {
    width / canonicalWidth
  }

  static func rescale(_ drawing: PKDrawing, from: CGFloat, to: CGFloat) -> PKDrawing {
    guard from > 0, abs(to - from) > 0.0001 else { return drawing }
    let k = to / from
    return drawing.transformed(using: CGAffineTransform(scaleX: k, y: k))
  }
}

final class DraftPaperBackgroundView: UIView {
  var style: String = "blank" {
    didSet {
      if oldValue != style {
        setNeedsDisplay()
      }
    }
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    isOpaque = true
    contentMode = .redraw
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
    super.traitCollectionDidChange(previousTraitCollection)
    setNeedsDisplay()
  }

  override func draw(_ rect: CGRect) {
    guard let ctx = UIGraphicsGetCurrentContext() else { return }
    let isDark = traitCollection.userInterfaceStyle == .dark
    let bgColor = isDark
      ? UIColor(red: 0.12, green: 0.11, blue: 0.10, alpha: 1.0)
      : UIColor(red: 0.99, green: 0.98, blue: 0.95, alpha: 1.0)
    let lineColor = isDark
      ? UIColor(white: 1.0, alpha: 0.14)
      : UIColor(red: 0.45, green: 0.50, blue: 0.58, alpha: 0.28)

    ctx.setFillColor(bgColor.cgColor)
    ctx.fill(rect)

    guard style == "lined" || style == "grid" else { return }

    ctx.setStrokeColor(lineColor.cgColor)
    ctx.setLineWidth(1.0 / max(UIScreen.main.scale, 1.0))

    let step: CGFloat = style == "grid" ? 28.0 : 34.0
    var y: CGFloat = step
    while y < bounds.height {
      ctx.move(to: CGPoint(x: 0, y: y))
      ctx.addLine(to: CGPoint(x: bounds.width, y: y))
      y += step
    }

    if style == "grid" {
      var x: CGFloat = step
      while x < bounds.width {
        ctx.move(to: CGPoint(x: x, y: 0))
        ctx.addLine(to: CGPoint(x: x, y: bounds.height))
        x += step
      }
    }
    ctx.strokePath()
  }
}

private final class PencilImageCache {
  static let shared = PencilImageCache()
  private let cache = NSCache<NSString, UIImage>()

  init() {
    cache.countLimit = 40
  }

  func image(for key: String) -> UIImage? {
    cache.object(forKey: key as NSString)
  }

  func set(_ image: UIImage, for key: String) {
    cache.setObject(image, forKey: key as NSString)
  }
}

/// 精确复用 Flutter 侧的夜读色彩矩阵，只作用于底图，不反色 PKCanvasView 上的笔迹。
private final class NightImageFilter {
  static let shared = NightImageFilter()
  private let context = CIContext(options: nil)

  func apply(mode: String, to image: UIImage) -> UIImage {
    guard mode == "dim" || mode == "invert", let ciImage = CIImage(image: image) else {
      return image
    }
    guard let filter = CIFilter(name: "CIColorMatrix") else {
      return image
    }
    filter.setValue(ciImage, forKey: kCIInputImageKey)
    if mode == "dim" {
      filter.setValue(CIVector(x: 0.66, y: 0, z: 0, w: 0), forKey: "inputRVector")
      filter.setValue(CIVector(x: 0, y: 0.60, z: 0, w: 0), forKey: "inputGVector")
      filter.setValue(CIVector(x: 0, y: 0, z: 0.50, w: 0), forKey: "inputBVector")
      filter.setValue(CIVector(x: 0, y: 0, z: 0, w: 1), forKey: "inputAVector")
      filter.setValue(CIVector(x: 0, y: 0, z: 0, w: 0), forKey: "inputBiasVector")
    } else {
      filter.setValue(CIVector(x: -0.86, y: 0, z: 0, w: 0), forKey: "inputRVector")
      filter.setValue(CIVector(x: 0, y: -0.82, z: 0, w: 0), forKey: "inputGVector")
      filter.setValue(CIVector(x: 0, y: 0, z: -0.74, w: 0), forKey: "inputBVector")
      filter.setValue(CIVector(x: 0, y: 0, z: 0, w: 1), forKey: "inputAVector")
      filter.setValue(
        CIVector(x: 242.0 / 255.0, y: 224.0 / 255.0, z: 194.0 / 255.0, w: 0),
        forKey: "inputBiasVector"
      )
    }
    guard let output = filter.outputImage,
          let cgImage = context.createCGImage(output, from: output.extent)
    else {
      return image
    }
    return UIImage(cgImage: cgImage, scale: image.scale, orientation: image.imageOrientation)
  }
}

final class PencilCanvasManager: NSObject, PKToolPickerObserver {
  static let shared = PencilCanvasManager()

  let toolPicker = PKToolPicker()
  private(set) var toolPickerVisible: Bool = false
  private var activeViews = NSHashTable<PencilCanvasPlatformView>.weakObjects()
  private weak var focusedView: PencilCanvasPlatformView?
  private var lastSelectedTool: PKTool?

  override init() {
    super.init()
    toolPicker.addObserver(self)
  }

  func register(_ view: PencilCanvasPlatformView) {
    activeViews.add(view)
    if let tool = lastSelectedTool {
      view.applyTool(tool)
    }
    if toolPickerVisible {
      focus(view, showPicker: true)
    }
  }

  func unregister(_ view: PencilCanvasPlatformView) {
    activeViews.remove(view)
    if focusedView === view {
      focusedView = activeViews.allObjects.last
    }
  }

  func focus(_ view: PencilCanvasPlatformView, showPicker: Bool) {
    focusedView = view
    toolPickerVisible = showPicker
    view.attachToolPicker(toolPicker, visible: showPicker)
  }

  func setToolPickerVisible(_ visible: Bool) {
    toolPickerVisible = visible
    if visible {
      (focusedView ?? activeViews.allObjects.last)?.attachToolPicker(toolPicker, visible: true)
    } else {
      // 双页、相邻页、草稿面板各有画布，哪个拿着工具栏都要收掉。
      for view in activeViews.allObjects {
        view.attachToolPicker(toolPicker, visible: false)
      }
    }
  }

  func undo(pageKey: String?) {
    targetView(pageKey: pageKey)?.performUndo()
  }

  func redo(pageKey: String?) {
    targetView(pageKey: pageKey)?.performRedo()
  }

  func clearPage(sessionKey: String, roleId: String, pageKey: String) {
    PencilNoteStore.shared.clearPage(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    for view in activeViews.allObjects where view.matches(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey) {
      view.clearCanvas()
    }
  }

  private func targetView(pageKey: String?) -> PencilCanvasPlatformView? {
    if let key = pageKey, !key.isEmpty,
       let match = activeViews.allObjects.first(where: { $0.pageKey == key }) {
      return match
    }
    return focusedView ?? activeViews.allObjects.last
  }

  func toolPickerSelectedToolDidChange(_ toolPicker: PKToolPicker) {
    lastSelectedTool = toolPicker.selectedTool
    for view in activeViews.allObjects {
      view.applyTool(toolPicker.selectedTool)
    }
  }
}

private final class PencilPageContainerView: UIView {
  var onLayout: (() -> Void)?

  override func layoutSubviews() {
    super.layoutSubviews()
    onLayout?()
  }
}

final class PencilCanvasPlatformView: NSObject, FlutterPlatformView, UIScrollViewDelegate, PKCanvasViewDelegate, UIGestureRecognizerDelegate {
  private let rootView = PencilPageContainerView()
  private let scrollView = UIScrollView()
  private let contentContainer = UIView()
  private let imageView = UIImageView()
  private let draftPaperView = DraftPaperBackgroundView()
  private let canvasView = PKCanvasView()
  private let channel: FlutterMethodChannel

  private var sessionKey: String
  private var roleId: String
  private(set) var pageKey: String
  private var imageUrl: String?
  private var deviceHeader: String?
  private var backgroundStyle: String?
  private var nightMode: String
  private var zoomEnabled: Bool
  private var rawImage: UIImage?
  private var contentAspect: CGFloat = 1.0 / sqrt(2.0)
  private var currentTask: URLSessionDataTask?
  private var saveWorkItem: DispatchWorkItem?
  private var isLoadingDrawing = false
  private var lastReportedZoomed = false
  /// 画布里笔迹当前的缩放：存储坐标 × drawingScale = 画布坐标。
  private var drawingScale: CGFloat = 1
  private let singleTap = UITapGestureRecognizer()
  private let doubleTap = UITapGestureRecognizer()
  private let longPress = UILongPressGestureRecognizer()

  init(
    frame: CGRect,
    viewIdentifier viewId: Int64,
    arguments args: Any?,
    binaryMessenger messenger: FlutterBinaryMessenger
  ) {
    let params = args as? [String: Any] ?? [:]
    self.sessionKey = (params["sessionKey"] as? String) ?? "default"
    self.roleId = (params["roleId"] as? String) ?? "default"
    self.pageKey = (params["pageKey"] as? String) ?? "page_1"
    self.imageUrl = params["imageUrl"] as? String
    self.deviceHeader = params["deviceHeader"] as? String
    self.backgroundStyle = params["backgroundStyle"] as? String
    self.nightMode = (params["nightMode"] as? String) ?? "off"
    self.zoomEnabled = (params["zoomEnabled"] as? Bool) ?? true
    let tapEnabled = (params["tapEnabled"] as? Bool) ?? false
    let longPressEnabled = (params["longPressEnabled"] as? Bool) ?? false
    let initialShowPicker = (params["showToolPicker"] as? Bool) ?? PencilCanvasManager.shared.toolPickerVisible

    self.channel = FlutterMethodChannel(
      name: "localdm/pencil_canvas_\(viewId)",
      binaryMessenger: messenger
    )
    super.init()

    setupHierarchy(frame: frame)
    setupGestures()
    applyGestureSwitches(tap: tapEnabled, longPress: longPressEnabled)

    if let typedData = params["assetBytes"] as? FlutterStandardTypedData,
       let img = UIImage(data: typedData.data) {
      applyRawImage(img)
    } else if let bg = backgroundStyle, !bg.isEmpty {
      applyDraftPaper(bg)
    } else if let url = imageUrl, !url.isEmpty {
      loadRemoteImage(urlString: url, deviceHeader: deviceHeader)
    }

    loadSavedDrawing()

    channel.setMethodCallHandler { [weak self] call, result in
      self?.handleMethodCall(call, result: result)
    }

    PencilCanvasManager.shared.register(self)
    if initialShowPicker {
      DispatchQueue.main.async { [weak self] in
        guard let self = self else { return }
        PencilCanvasManager.shared.focus(self, showPicker: true)
      }
    }
  }

  deinit {
    currentTask?.cancel()
    flushSaveSynchronously()
    PencilCanvasManager.shared.unregister(self)
  }

  func view() -> UIView {
    rootView
  }

  func matches(sessionKey: String, roleId: String, pageKey: String) -> Bool {
    self.sessionKey == sessionKey && self.roleId == roleId && self.pageKey == pageKey
  }

  private func setupHierarchy(frame: CGRect) {
    rootView.frame = frame
    rootView.backgroundColor = .clear
    rootView.clipsToBounds = true
    rootView.onLayout = { [weak self] in
      self?.layoutContent()
    }

    scrollView.frame = rootView.bounds
    scrollView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scrollView.delegate = self
    scrollView.minimumZoomScale = 1.0
    scrollView.maximumZoomScale = zoomEnabled ? 4.0 : 1.0
    scrollView.bouncesZoom = true
    scrollView.showsHorizontalScrollIndicator = false
    scrollView.showsVerticalScrollIndicator = false
    scrollView.backgroundColor = .clear
    scrollView.delaysContentTouches = false
    // 只用 Apple Pencil 写字：缩放和平移只认手指，笔落下不会拖动原稿
    let fingerOnly = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    scrollView.panGestureRecognizer.allowedTouchTypes = fingerOnly
    scrollView.pinchGestureRecognizer?.allowedTouchTypes = fingerOnly
    rootView.addSubview(scrollView)

    contentContainer.backgroundColor = .clear
    contentContainer.clipsToBounds = true
    scrollView.addSubview(contentContainer)

    imageView.contentMode = .scaleToFill
    imageView.backgroundColor = .clear
    imageView.isUserInteractionEnabled = false
    contentContainer.addSubview(imageView)

    draftPaperView.isHidden = true
    draftPaperView.isUserInteractionEnabled = false
    contentContainer.addSubview(draftPaperView)

    canvasView.delegate = self
    canvasView.isOpaque = false
    canvasView.backgroundColor = .clear
    // 画布自身不滚动，缩放和平移全部由外层 UIScrollView 管
    canvasView.isScrollEnabled = false
    canvasView.bounces = false
    canvasView.drawingPolicy = .pencilOnly
    contentContainer.addSubview(canvasView)
  }

  private func setupGestures() {
    let undoTap = UITapGestureRecognizer(target: self, action: #selector(handleTwoFingerTap))
    undoTap.numberOfTouchesRequired = 2
    undoTap.numberOfTapsRequired = 1
    undoTap.cancelsTouchesInView = false
    undoTap.delegate = self
    scrollView.addGestureRecognizer(undoTap)

    let redoTap = UITapGestureRecognizer(target: self, action: #selector(handleThreeFingerTap))
    redoTap.numberOfTouchesRequired = 3
    redoTap.numberOfTapsRequired = 1
    redoTap.cancelsTouchesInView = false
    redoTap.delegate = self
    scrollView.addGestureRecognizer(redoTap)

    // 避免双指点按误触发三指点按
    undoTap.require(toFail: redoTap)

    let fingerOnly = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    singleTap.addTarget(self, action: #selector(handleSingleTap))
    doubleTap.addTarget(self, action: #selector(handleDoubleTap(_:)))
    longPress.addTarget(self, action: #selector(handleLongPress(_:)))
    doubleTap.numberOfTapsRequired = 2
    for g in [singleTap, doubleTap, longPress] as [UIGestureRecognizer] {
      g.allowedTouchTypes = fingerOnly
      g.cancelsTouchesInView = false
      g.delegate = self
      scrollView.addGestureRecognizer(g)
    }
    // 能缩放时单击要等双击判定落空；不能缩放时 doubleTap 关掉，单击不用等。
    singleTap.require(toFail: doubleTap)
  }

  private func applyGestureSwitches(tap: Bool, longPress enabled: Bool) {
    singleTap.isEnabled = tap
    doubleTap.isEnabled = zoomEnabled
    longPress.isEnabled = enabled
  }

  @objc private func handleSingleTap() {
    channel.invokeMethod("onTap", arguments: nil)
  }

  @objc private func handleDoubleTap(_ g: UITapGestureRecognizer) {
    guard zoomEnabled else { return }
    if scrollView.zoomScale > 1.01 {
      scrollView.setZoomScale(1, animated: true)
      return
    }
    let p = g.location(in: contentContainer)
    let k: CGFloat = 2.5
    let size = CGSize(width: scrollView.bounds.width / k, height: scrollView.bounds.height / k)
    scrollView.zoom(to: CGRect(x: p.x - size.width / 2, y: p.y - size.height / 2, width: size.width, height: size.height), animated: true)
  }

  @objc private func handleLongPress(_ g: UILongPressGestureRecognizer) {
    if g.state == .began {
      channel.invokeMethod("onLongPress", arguments: nil)
    }
  }

  func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer
  ) -> Bool {
    true
  }

  @objc private func handleTwoFingerTap() {
    performUndo()
  }

  @objc private func handleThreeFingerTap() {
    performRedo()
  }

  func performUndo() {
    if canvasView.undoManager?.canUndo == true {
      canvasView.undoManager?.undo()
      scheduleSave()
      notifyUndoState()
    }
  }

  func performRedo() {
    if canvasView.undoManager?.canRedo == true {
      canvasView.undoManager?.redo()
      scheduleSave()
      notifyUndoState()
    }
  }

  func clearCanvas() {
    isLoadingDrawing = true
    canvasView.drawing = PKDrawing()
    isLoadingDrawing = false
    PencilNoteStore.shared.clearPage(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    notifyUndoState()
  }

  func applyTool(_ tool: PKTool) {
    canvasView.tool = tool
  }

  func attachToolPicker(_ picker: PKToolPicker, visible: Bool) {
    picker.addObserver(canvasView)
    picker.setVisible(visible, forFirstResponder: canvasView)
    if visible {
      canvasView.becomeFirstResponder()
    } else if canvasView.isFirstResponder {
      canvasView.resignFirstResponder()
    }
  }

  private func applyDraftPaper(_ style: String) {
    rawImage = nil
    imageView.isHidden = true
    draftPaperView.isHidden = false
    draftPaperView.style = style
    contentAspect = 1.0 / sqrt(2.0)
    layoutContent()
  }

  private func applyRawImage(_ image: UIImage) {
    rawImage = image
    draftPaperView.isHidden = true
    imageView.isHidden = false
    if image.size.height > 0 {
      contentAspect = image.size.width / image.size.height
    }
    imageView.image = NightImageFilter.shared.apply(mode: nightMode, to: image)
    layoutContent()
  }

  private func loadRemoteImage(urlString: String, deviceHeader: String?) {
    currentTask?.cancel()
    if let cached = PencilImageCache.shared.image(for: urlString) {
      applyRawImage(cached)
      return
    }
    guard let url = URL(string: urlString) else { return }
    var request = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 10)
    if let device = deviceHeader, !device.isEmpty {
      request.setValue(device, forHTTPHeaderField: "X-LocalDm-Device")
    }
    let task = URLSession.shared.dataTask(with: request) { [weak self] data, response, _ in
      guard let self = self,
            let http = response as? HTTPURLResponse,
            http.statusCode == 200,
            let data = data,
            let img = UIImage(data: data)
      else { return }
      PencilImageCache.shared.set(img, for: urlString)
      DispatchQueue.main.async {
        if self.imageUrl == urlString {
          self.applyRawImage(img)
        }
      }
    }
    currentTask = task
    task.resume()
  }

  private func layoutContent() {
    let bounds = rootView.bounds
    guard bounds.width > 1, bounds.height > 1 else { return }

    let aspect = contentAspect > 0 ? contentAspect : (1.0 / sqrt(2.0))
    let fittedWidth: CGFloat
    let fittedHeight: CGFloat
    if bounds.width / bounds.height > aspect {
      fittedHeight = bounds.height
      fittedWidth = fittedHeight * aspect
    } else {
      fittedWidth = bounds.width
      fittedHeight = fittedWidth / aspect
    }

    let previousScale = scrollView.zoomScale
    let targetSize = CGSize(width: floor(fittedWidth), height: floor(fittedHeight))

    if contentContainer.bounds.size != targetSize {
      scrollView.zoomScale = 1.0
      contentContainer.frame = CGRect(origin: .zero, size: targetSize)
      imageView.frame = contentContainer.bounds
      draftPaperView.frame = contentContainer.bounds
      canvasView.frame = contentContainer.bounds
      scrollView.contentSize = targetSize
      let newScale = PencilGeometry.scale(forCanvasWidth: targetSize.width)
      if abs(newScale - drawingScale) > 0.0001 {
        isLoadingDrawing = true
        canvasView.drawing = PencilGeometry.rescale(canvasView.drawing, from: drawingScale, to: newScale)
        drawingScale = newScale
        canvasView.undoManager?.removeAllActions() // 撤销记录是旧尺寸的笔画
        isLoadingDrawing = false
      }
      if previousScale > 1.01 && zoomEnabled {
        scrollView.zoomScale = min(previousScale, scrollView.maximumZoomScale)
      }
    }
    centerContentInScrollView()
  }

  private func centerContentInScrollView() {
    let boundsSize = scrollView.bounds.size
    let contentSize = scrollView.contentSize
    let horizontalInset = max(0, (boundsSize.width - contentSize.width) * 0.5)
    let verticalInset = max(0, (boundsSize.height - contentSize.height) * 0.5)
    scrollView.contentInset = UIEdgeInsets(
      top: verticalInset,
      left: horizontalInset,
      bottom: verticalInset,
      right: horizontalInset
    )
  }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? {
    zoomEnabled ? contentContainer : nil
  }

  func scrollViewDidZoom(_ scrollView: UIScrollView) {
    centerContentInScrollView()
    let zoomed = scrollView.zoomScale > 1.01
    if zoomed != lastReportedZoomed {
      lastReportedZoomed = zoomed
      channel.invokeMethod("onZoomChanged", arguments: ["zoomed": zoomed])
    }
  }

  private func loadSavedDrawing() {
    isLoadingDrawing = true
    canvasView.drawing = PencilGeometry.rescale(
      PencilNoteStore.shared.loadDrawing(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey),
      from: 1,
      to: drawingScale
    )
    canvasView.undoManager?.removeAllActions()
    isLoadingDrawing = false
    notifyUndoState()
  }

  func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
    guard !isLoadingDrawing else { return }
    PencilCanvasManager.shared.focus(self, showPicker: PencilCanvasManager.shared.toolPickerVisible)
    scheduleSave()
    notifyUndoState()
  }

  private func scheduleSave() {
    saveWorkItem?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self = self else { return }
      PencilNoteStore.shared.saveDrawing(
        PencilGeometry.rescale(self.canvasView.drawing, from: self.drawingScale, to: 1),
        sessionKey: self.sessionKey,
        roleId: self.roleId,
        pageKey: self.pageKey
      )
    }
    saveWorkItem = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2, execute: work)
  }

  private func flushSaveSynchronously() {
    guard saveWorkItem != nil else { return }
    saveWorkItem?.cancel()
    saveWorkItem = nil
    PencilNoteStore.shared.saveDrawing(
      PencilGeometry.rescale(canvasView.drawing, from: drawingScale, to: 1),
      sessionKey: sessionKey,
      roleId: roleId,
      pageKey: pageKey,
      sync: true
    )
  }

  private func notifyUndoState() {
    channel.invokeMethod("onUndoStateChanged", arguments: [
      "canUndo": canvasView.undoManager?.canUndo ?? false,
      "canRedo": canvasView.undoManager?.canRedo ?? false,
    ])
  }

  private func handleMethodCall(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    switch call.method {
    case "updateConfig":
      let params = call.arguments as? [String: Any] ?? [:]
      let newSession = (params["sessionKey"] as? String) ?? sessionKey
      let newRole = (params["roleId"] as? String) ?? roleId
      let newPage = (params["pageKey"] as? String) ?? pageKey
      let identityChanged = newSession != sessionKey || newRole != roleId || newPage != pageKey
      if identityChanged {
        flushSaveSynchronously()
        sessionKey = newSession
        roleId = newRole
        pageKey = newPage
      }
      if let zoom = params["zoomEnabled"] as? Bool {
        zoomEnabled = zoom
        scrollView.maximumZoomScale = zoom ? 4.0 : 1.0
        if !zoom {
          scrollView.zoomScale = 1.0
        }
      }
      applyGestureSwitches(
        tap: (params["tapEnabled"] as? Bool) ?? singleTap.isEnabled,
        longPress: (params["longPressEnabled"] as? Bool) ?? longPress.isEnabled
      )
      if let night = params["nightMode"] as? String, night != nightMode {
        nightMode = night
        if let raw = rawImage {
          imageView.image = NightImageFilter.shared.apply(mode: nightMode, to: raw)
        }
      }
      if let bg = params["backgroundStyle"] as? String, !bg.isEmpty {
        backgroundStyle = bg
        applyDraftPaper(bg)
      } else if let typedData = params["assetBytes"] as? FlutterStandardTypedData,
                let img = UIImage(data: typedData.data) {
        backgroundStyle = nil
        applyRawImage(img)
      } else if let url = params["imageUrl"] as? String, !url.isEmpty, url != imageUrl {
        backgroundStyle = nil
        imageUrl = url
        deviceHeader = params["deviceHeader"] as? String
        loadRemoteImage(urlString: url, deviceHeader: deviceHeader)
      }
      if identityChanged {
        loadSavedDrawing()
      }
      result(nil)
    case "undo":
      performUndo()
      result(nil)
    case "redo":
      performRedo()
      result(nil)
    case "clear":
      clearCanvas()
      result(nil)
    case "setToolPickerVisible":
      let visible = (call.arguments as? [String: Any])?["visible"] as? Bool ?? false
      PencilCanvasManager.shared.focus(self, showPicker: visible)
      result(nil)
    default:
      result(FlutterMethodNotImplemented)
    }
  }
}

final class PencilCanvasViewFactory: NSObject, FlutterPlatformViewFactory {
  private let messenger: FlutterBinaryMessenger

  init(messenger: FlutterBinaryMessenger) {
    self.messenger = messenger
    super.init()
  }

  func createArgsCodec() -> FlutterMessageCodec & NSObjectProtocol {
    FlutterStandardMessageCodec.sharedInstance()
  }

  func create(
    withFrame frame: CGRect,
    viewIdentifier viewId: Int64,
    arguments args: Any?
  ) -> FlutterPlatformView {
    PencilCanvasPlatformView(
      frame: frame,
      viewIdentifier: viewId,
      arguments: args,
      binaryMessenger: messenger
    )
  }
}

final class PencilCanvasPlugin: NSObject {
  static func register(with registry: FlutterPluginRegistry) {
    guard let registrar = registry.registrar(forPlugin: "PencilCanvasPlugin") else { return }
    let messenger = registrar.messenger()
    let factory = PencilCanvasViewFactory(messenger: messenger)
    registrar.register(factory, withId: "localdm/pencil_canvas")

    let channel = FlutterMethodChannel(name: "localdm/pencil_kit", binaryMessenger: messenger)
    channel.setMethodCallHandler { call, result in
      let args = call.arguments as? [String: Any] ?? [:]
      switch call.method {
      case "setToolPickerVisible":
        let visible = (args["visible"] as? Bool) ?? false
        PencilCanvasManager.shared.setToolPickerVisible(visible)
        result(nil)
      case "undo":
        PencilCanvasManager.shared.undo(pageKey: args["pageKey"] as? String)
        result(nil)
      case "redo":
        PencilCanvasManager.shared.redo(pageKey: args["pageKey"] as? String)
        result(nil)
      case "clearPage":
        if let sessionKey = args["sessionKey"] as? String,
           let roleId = args["roleId"] as? String,
           let pageKey = args["pageKey"] as? String {
          PencilCanvasManager.shared.clearPage(
            sessionKey: sessionKey,
            roleId: roleId,
            pageKey: pageKey
          )
        }
        result(nil)
      case "clearSession":
        let keep = args["keepSessionKey"] as? String
        PencilNoteStore.shared.clearOtherSessions(keeping: keep)
        result(nil)
      default:
        result(FlutterMethodNotImplemented)
      }
    }
  }
}
