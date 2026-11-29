// Ported from apps/tablet/ios/Runner/PencilCanvasPlugin.swift to Expo Modules API.

import CoreImage
import ExpoModulesCore
import PencilKit
import UIKit

final class PencilNoteStore {
  static let shared = PencilNoteStore()

  private let fileManager = FileManager.default
  private let ioQueue = DispatchQueue(label: "localdm.pencilkit.store", qos: .utility)
  private var memoryCache: [String: PKDrawing] = [:]

  private func cacheKey(sessionKey: String, roleId: String, pageKey: String) -> String {
    "\(sanitize(sessionKey))|\(sanitize(roleId))|\(sanitize(pageKey))"
  }

  private var rootDirectory: URL {
    let docs = fileManager.urls(for: .documentDirectory, in: .userDomainMask).first!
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

  func cacheDrawing(_ drawing: PKDrawing, sessionKey: String, roleId: String, pageKey: String) {
    let key = cacheKey(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    ioQueue.async {
      self.memoryCache[key] = drawing
    }
  }

  func loadDrawing(sessionKey: String, roleId: String, pageKey: String) -> PKDrawing {
    let key = cacheKey(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    let url = fileURL(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    return ioQueue.sync {
      if let cached = self.memoryCache[key] {
        return cached
      }
      guard let data = try? Data(contentsOf: url), !data.isEmpty else {
        return PKDrawing()
      }
      let loaded = (try? PKDrawing(data: data)) ?? PKDrawing()
      self.memoryCache[key] = loaded
      return loaded
    }
  }

  func saveDrawing(_ drawing: PKDrawing, sessionKey: String, roleId: String, pageKey: String, sync: Bool = false) {
    let key = cacheKey(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    let data = drawing.dataRepresentation()
    let url = fileURL(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    let work = {
      self.memoryCache[key] = drawing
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
    let key = cacheKey(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    let url = fileURL(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    ioQueue.async {
      self.memoryCache.removeValue(forKey: key)
      try? self.fileManager.removeItem(at: url)
    }
  }

  func clearOtherSessions(keeping keepSessionKey: String?) {
    let keepName = keepSessionKey.map { sanitize($0) }
    ioQueue.async {
      if let keepName = keepName {
        self.memoryCache = self.memoryCache.filter { $0.key.hasPrefix("\(keepName)|") }
      } else {
        self.memoryCache.removeAll()
      }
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
      if oldValue != style { setNeedsDisplay() }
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

final class PencilImageCache {
  static let shared = PencilImageCache()
  private let cache = NSCache<NSString, UIImage>()
  private let preloadQueue = DispatchQueue(label: "localdm.pencilkit.preload", qos: .utility)

  init() {
    cache.countLimit = 60
    cache.totalCostLimit = 128 * 1024 * 1024
  }

  func image(for key: String) -> UIImage? {
    cache.object(forKey: key as NSString)
  }

  func set(_ image: UIImage, for key: String) {
    let cost = image.cgImage.map { $0.bytesPerRow * $0.height } ?? Int(image.size.width * image.size.height * 4)
    cache.setObject(image, forKey: key as NSString, cost: max(0, cost))
  }

  func preload(urls: [String], deviceHeader: String?, secretHeader: String?) {
    let limited = Array(urls.prefix(48))
    preloadQueue.async { [weak self] in
      guard let self else { return }
      for urlString in limited {
        if self.image(for: urlString) != nil { continue }
        guard let url = URL(string: urlString) else { continue }
        var request = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 10)
        if let d = deviceHeader, !d.isEmpty { request.setValue(d, forHTTPHeaderField: "X-LocalDm-Device") }
        if let s = secretHeader, !s.isEmpty { request.setValue(s, forHTTPHeaderField: "X-LocalDm-Secret") }
        let sem = DispatchSemaphore(value: 0)
        URLSession.shared.dataTask(with: request) { data, response, _ in
          defer { sem.signal() }
          if let http = response as? HTTPURLResponse, http.statusCode == 200,
             let data, let img = UIImage(data: data) {
            self.set(img, for: urlString)
          }
        }.resume()
        _ = sem.wait(timeout: .now() + 10)
      }
    }
  }
}

private final class NightImageFilter {
  static let shared = NightImageFilter()
  private let context = CIContext(options: nil)

  func apply(mode: String, to image: UIImage) -> UIImage {
    guard mode == "dim" || mode == "invert", let ciImage = CIImage(image: image) else {
      return image
    }
    guard let filter = CIFilter(name: "CIColorMatrix") else { return image }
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
      filter.setValue(CIVector(x: 242.0 / 255.0, y: 224.0 / 255.0, z: 194.0 / 255.0, w: 0), forKey: "inputBiasVector")
    }
    guard let output = filter.outputImage,
          let cgImage = context.createCGImage(output, from: output.extent)
    else { return image }
    return UIImage(cgImage: cgImage, scale: image.scale, orientation: image.imageOrientation)
  }
}

final class PencilCanvasManager: NSObject, PKToolPickerObserver {
  static let shared = PencilCanvasManager()
  let toolPicker = PKToolPicker()
  private(set) var toolPickerVisible = false
  private var activeViews = NSHashTable<LocalDmPencilKitCanvasView>.weakObjects()
  private weak var focusedView: LocalDmPencilKitCanvasView?
  private var lastSelectedTool: PKTool?

  override init() {
    super.init()
    toolPicker.addObserver(self)
  }

  func register(_ view: LocalDmPencilKitCanvasView) {
    activeViews.add(view)
    if let tool = lastSelectedTool { view.applyTool(tool) }
    if toolPickerVisible { focus(view, showPicker: true) }
  }

  func unregister(_ view: LocalDmPencilKitCanvasView) {
    activeViews.remove(view)
    if focusedView === view { focusedView = activeViews.allObjects.last }
  }

  func focus(_ view: LocalDmPencilKitCanvasView, showPicker: Bool) {
    focusedView = view
    toolPickerVisible = showPicker
    view.attachToolPicker(toolPicker, visible: showPicker)
  }

  func setToolPickerVisible(_ visible: Bool) {
    toolPickerVisible = visible
    if visible {
      (focusedView ?? activeViews.allObjects.last)?.attachToolPicker(toolPicker, visible: true)
    } else {
      for view in activeViews.allObjects { view.attachToolPicker(toolPicker, visible: false) }
    }
  }

  func undo(pageKey: String?) { targetView(pageKey: pageKey)?.performUndo() }
  func redo(pageKey: String?) { targetView(pageKey: pageKey)?.performRedo() }

  func clearPage(sessionKey: String, roleId: String, pageKey: String?) {
    let key = (pageKey?.isEmpty == false) ? pageKey! : (focusedView?.pageKey ?? "")
    guard !key.isEmpty else { return }
    PencilNoteStore.shared.clearPage(sessionKey: sessionKey, roleId: roleId, pageKey: key)
    for view in activeViews.allObjects where view.matches(sessionKey: sessionKey, roleId: roleId, pageKey: key) {
      view.clearCanvas()
    }
  }

  func broadcastDrawing(_ canonicalDrawing: PKDrawing, from sender: LocalDmPencilKitCanvasView, sessionKey: String, roleId: String, pageKey: String) {
    for view in activeViews.allObjects where view !== sender && view.matches(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey) {
      view.applySyncedDrawing(canonicalDrawing)
    }
  }

  private func targetView(pageKey: String?) -> LocalDmPencilKitCanvasView? {
    if let key = pageKey, !key.isEmpty {
      if let focused = focusedView, focused.pageKey == key { return focused }
      if let match = activeViews.allObjects.first(where: { $0.pageKey == key }) { return match }
    }
    return focusedView ?? activeViews.allObjects.last
  }

  func toolPickerSelectedToolDidChange(_ toolPicker: PKToolPicker) {
    lastSelectedTool = toolPicker.selectedTool
    for view in activeViews.allObjects { view.applyTool(toolPicker.selectedTool) }
  }
}

final class LocalDmPencilKitCanvasView: ExpoView, UIScrollViewDelegate, PKCanvasViewDelegate, UIGestureRecognizerDelegate {
  let onReady = EventDispatcher()
  let onZoomChanged = EventDispatcher()
  let onTap = EventDispatcher()
  let onLongPress = EventDispatcher()
  let onPencilTouch = EventDispatcher()
  let onDismissDragUpdate = EventDispatcher()
  let onDismissDragEnd = EventDispatcher()

  private let scrollView = UIScrollView()
  private let contentContainer = UIView()
  private let imageView = UIImageView()
  private let draftPaperView = DraftPaperBackgroundView()
  private let canvasView = PKCanvasView()

  var sessionKey: String = "default"
  var roleId: String = "default"
  private(set) var pageKey: String = "page_1"
  var nextPageKey: String = "page_1"
  var nextImageUrl: String = ""
  var nextDeviceHeader: String = ""
  var nextSecretHeader: String = ""
  var nextBackgroundStyle: String = ""
  var nextNightMode: String = "off"
  var nextZoomEnabled: Bool = true
  var nextTapEnabled: Bool = false
  var nextLongPressEnabled: Bool = false
  var nextDismissEnabled: Bool = false
  var nextShowToolPicker: Bool = false
  private var imageUrl: String = ""
  private var deviceHeader: String = ""
  private var secretHeader: String = ""
  private var backgroundStyle: String = ""
  private var nightMode: String = "off"
  private var zoomEnabled: Bool = true
  private var rawImage: UIImage?
  private var contentAspect: CGFloat = 1.0 / sqrt(2.0)
  private var currentTask: URLSessionDataTask?
  private var saveWorkItem: DispatchWorkItem?
  private var isLoadingDrawing = false
  private var lastReportedZoomed = false
  private var drawingScale: CGFloat = 1

  private let undoTap = UITapGestureRecognizer()
  private let redoTap = UITapGestureRecognizer()
  private let singleTap = UITapGestureRecognizer()
  private let doubleTap = UITapGestureRecognizer()
  private let longPress = UILongPressGestureRecognizer()
  private let dismissPan = UIPanGestureRecognizer()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    setupHierarchy()
    setupGestures()
    PencilCanvasManager.shared.register(self)
  }

  deinit {
    currentTask?.cancel()
    flushSaveSynchronously()
    PencilCanvasManager.shared.unregister(self)
  }

  func matches(sessionKey: String, roleId: String, pageKey: String) -> Bool {
    self.sessionKey == sessionKey && self.roleId == roleId && self.pageKey == pageKey
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    layoutContent()
  }

  private func setupHierarchy() {
    backgroundColor = .clear
    clipsToBounds = true

    scrollView.frame = bounds
    scrollView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scrollView.delegate = self
    scrollView.minimumZoomScale = 1.0
    scrollView.maximumZoomScale = 4.0
    scrollView.bouncesZoom = true
    scrollView.showsHorizontalScrollIndicator = false
    scrollView.showsVerticalScrollIndicator = false
    scrollView.backgroundColor = .clear
    scrollView.delaysContentTouches = false
    let fingerOnly = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    scrollView.panGestureRecognizer.allowedTouchTypes = fingerOnly
    scrollView.pinchGestureRecognizer?.allowedTouchTypes = fingerOnly
    addSubview(scrollView)

    contentContainer.backgroundColor = .clear
    contentContainer.clipsToBounds = true
    scrollView.addSubview(contentContainer)

    imageView.contentMode = .scaleToFill
    imageView.isUserInteractionEnabled = false
    contentContainer.addSubview(imageView)

    draftPaperView.isHidden = true
    draftPaperView.isUserInteractionEnabled = false
    contentContainer.addSubview(draftPaperView)

    canvasView.delegate = self
    canvasView.isOpaque = false
    canvasView.backgroundColor = .clear
    canvasView.isScrollEnabled = false
    canvasView.bounces = false
    canvasView.drawingPolicy = .pencilOnly
    contentContainer.addSubview(canvasView)
  }

  private func setupGestures() {
    undoTap.addTarget(self, action: #selector(handleTwoFingerTap))
    undoTap.numberOfTouchesRequired = 2
    undoTap.cancelsTouchesInView = false
    undoTap.delegate = self
    scrollView.addGestureRecognizer(undoTap)

    redoTap.addTarget(self, action: #selector(handleThreeFingerTap))
    redoTap.numberOfTouchesRequired = 3
    redoTap.cancelsTouchesInView = false
    redoTap.delegate = self
    scrollView.addGestureRecognizer(redoTap)
    undoTap.require(toFail: redoTap)

    let fingerOnly = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
    singleTap.addTarget(self, action: #selector(handleSingleTap))
    doubleTap.addTarget(self, action: #selector(handleDoubleTap(_:)))
    doubleTap.numberOfTapsRequired = 2
    longPress.addTarget(self, action: #selector(handleLongPress(_:)))
    dismissPan.addTarget(self, action: #selector(handleDismissPan(_:)))
    dismissPan.maximumNumberOfTouches = 1
    for g in [singleTap, doubleTap, longPress, dismissPan] as [UIGestureRecognizer] {
      g.allowedTouchTypes = fingerOnly
      g.cancelsTouchesInView = false
      g.delegate = self
      scrollView.addGestureRecognizer(g)
    }
    singleTap.require(toFail: doubleTap)
    singleTap.require(toFail: longPress)
    singleTap.require(toFail: undoTap)
    singleTap.require(toFail: redoTap)
  }

  func commitProps() {
    updateProps(
      sessionKey: sessionKey,
      roleId: roleId,
      pageKey: nextPageKey,
      imageUrl: nextImageUrl,
      deviceHeader: nextDeviceHeader,
      secretHeader: nextSecretHeader,
      backgroundStyle: nextBackgroundStyle,
      nightMode: nextNightMode,
      zoomEnabled: nextZoomEnabled,
      tapEnabled: nextTapEnabled,
      longPressEnabled: nextLongPressEnabled,
      dismissEnabled: nextDismissEnabled,
      showToolPicker: nextShowToolPicker
    )
  }

  func updateProps(
    sessionKey: String,
    roleId: String,
    pageKey: String,
    imageUrl: String,
    deviceHeader: String,
    secretHeader: String,
    backgroundStyle: String,
    nightMode: String,
    zoomEnabled: Bool,
    tapEnabled: Bool,
    longPressEnabled: Bool,
    dismissEnabled: Bool,
    showToolPicker: Bool
  ) {
    let identityChanged = sessionKey != self.sessionKey || roleId != self.roleId || pageKey != self.pageKey
    if identityChanged {
      flushSaveSynchronously()
      self.sessionKey = sessionKey
      self.roleId = roleId
      self.pageKey = pageKey
      scrollView.zoomScale = 1.0
    }
    self.zoomEnabled = zoomEnabled
    scrollView.maximumZoomScale = zoomEnabled ? 4.0 : 1.0
    if !zoomEnabled { scrollView.zoomScale = 1.0 }
    singleTap.isEnabled = tapEnabled
    doubleTap.isEnabled = zoomEnabled
    longPress.isEnabled = longPressEnabled
    dismissPan.isEnabled = dismissEnabled

    if nightMode != self.nightMode {
      self.nightMode = nightMode
      if let raw = rawImage { imageView.image = NightImageFilter.shared.apply(mode: nightMode, to: raw) }
    }

    self.deviceHeader = deviceHeader
    self.secretHeader = secretHeader

    if !backgroundStyle.isEmpty {
      self.backgroundStyle = backgroundStyle
      rawImage = nil
      imageView.isHidden = true
      draftPaperView.isHidden = false
      draftPaperView.style = backgroundStyle
      contentAspect = 1.0 / sqrt(2.0)
      layoutContent()
    } else if !imageUrl.isEmpty && imageUrl != self.imageUrl {
      self.backgroundStyle = ""
      self.imageUrl = imageUrl
      loadRemoteImage(urlString: imageUrl)
    }

    if identityChanged { loadSavedDrawing() }
    if showToolPicker {
      PencilCanvasManager.shared.focus(self, showPicker: true)
    }
  }

  @objc private func handleSingleTap() { onTap([:]) }
  @objc private func handleLongPress(_ g: UILongPressGestureRecognizer) {
    if g.state == .began { onLongPress([:]) }
  }
  @objc private func handleDoubleTap(_ g: UITapGestureRecognizer) {
    guard zoomEnabled else { return }
    if scrollView.zoomScale > 1.01 {
      scrollView.setZoomScale(1, animated: true)
      return
    }
    let p = g.location(in: contentContainer)
    let k: CGFloat = 2.5
    let sz = CGSize(width: scrollView.bounds.width / k, height: scrollView.bounds.height / k)
    scrollView.zoom(to: CGRect(x: p.x - sz.width / 2, y: p.y - sz.height / 2, width: sz.width, height: sz.height), animated: true)
  }
  @objc private func handleDismissPan(_ g: UIPanGestureRecognizer) {
    guard scrollView.zoomScale <= 1.01 else { return }
    switch g.state {
    case .changed:
      let delta = g.translation(in: self).y
      g.setTranslation(.zero, in: self)
      onDismissDragUpdate(["dy": Double(delta)])
    case .ended, .cancelled, .failed:
      onDismissDragEnd(["velocityY": Double(g.velocity(in: self).y)])
    default: break
    }
  }
  @objc private func handleTwoFingerTap() { performUndo() }
  @objc private func handleThreeFingerTap() { performRedo() }

  func performUndo() {
    if canvasView.undoManager?.canUndo == true {
      canvasView.undoManager?.undo()
      broadcastCurrentDrawing()
      scheduleSave()
    }
  }

  func performRedo() {
    if canvasView.undoManager?.canRedo == true {
      canvasView.undoManager?.redo()
      broadcastCurrentDrawing()
      scheduleSave()
    }
  }

  func applySyncedDrawing(_ canonicalDrawing: PKDrawing) {
    isLoadingDrawing = true
    canvasView.drawing = PencilGeometry.rescale(canonicalDrawing, from: 1, to: drawingScale)
    canvasView.undoManager?.removeAllActions()
    isLoadingDrawing = false
  }

  private func broadcastCurrentDrawing() {
    let canonical = PencilGeometry.rescale(canvasView.drawing, from: drawingScale, to: 1)
    PencilCanvasManager.shared.broadcastDrawing(canonical, from: self, sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
  }

  func clearCanvas() {
    isLoadingDrawing = true
    canvasView.drawing = PKDrawing()
    isLoadingDrawing = false
    PencilNoteStore.shared.clearPage(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
  }

  func applyTool(_ tool: PKTool) { canvasView.tool = tool }

  func attachToolPicker(_ picker: PKToolPicker, visible: Bool) {
    picker.addObserver(canvasView)
    picker.setVisible(visible, forFirstResponder: canvasView)
    if visible { canvasView.becomeFirstResponder() }
    else if canvasView.isFirstResponder { canvasView.resignFirstResponder() }
  }

  private func loadRemoteImage(urlString: String) {
    currentTask?.cancel()
    if let cached = PencilImageCache.shared.image(for: urlString) {
      applyRawImage(cached)
      return
    }
    guard let url = URL(string: urlString) else { return }
    var req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 10)
    if !deviceHeader.isEmpty { req.setValue(deviceHeader, forHTTPHeaderField: "X-LocalDm-Device") }
    if !secretHeader.isEmpty { req.setValue(secretHeader, forHTTPHeaderField: "X-LocalDm-Secret") }
    let task = URLSession.shared.dataTask(with: req) { [weak self] data, response, _ in
      guard let self else { return }
      if url.isFileURL || (response as? HTTPURLResponse)?.statusCode == 200,
         let data, let img = UIImage(data: data) {
        PencilImageCache.shared.set(img, for: urlString)
        DispatchQueue.main.async {
          if self.imageUrl == urlString { self.applyRawImage(img) }
        }
      }
    }
    currentTask = task
    task.resume()
  }

  private func applyRawImage(_ image: UIImage) {
    rawImage = image
    draftPaperView.isHidden = true
    imageView.isHidden = false
    if image.size.height > 0 { contentAspect = image.size.width / image.size.height }
    imageView.image = NightImageFilter.shared.apply(mode: nightMode, to: image)
    layoutContent()
    onReady(["pageKey": pageKey])
  }

  private func layoutContent() {
    guard bounds.width > 1, bounds.height > 1 else { return }
    let aspect = contentAspect > 0 ? contentAspect : (1.0 / sqrt(2.0))
    let fittedW: CGFloat
    let fittedH: CGFloat
    if bounds.width / bounds.height > aspect {
      fittedH = bounds.height
      fittedW = fittedH * aspect
    } else {
      fittedW = bounds.width
      fittedH = fittedW / aspect
    }
    let targetSize = CGSize(width: floor(fittedW), height: floor(fittedH))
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
        canvasView.undoManager?.removeAllActions()
        isLoadingDrawing = false
      }
    }
    let offsetX = max(0, (scrollView.bounds.width - contentContainer.frame.width) * 0.5)
    let offsetY = max(0, (scrollView.bounds.height - contentContainer.frame.height) * 0.5)
    contentContainer.frame.origin = CGPoint(x: offsetX, y: offsetY)
  }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? { zoomEnabled ? contentContainer : nil }

  func scrollViewDidZoom(_ scrollView: UIScrollView) {
    let offsetX = max(0, (scrollView.bounds.width - contentContainer.frame.width) * 0.5)
    let offsetY = max(0, (scrollView.bounds.height - contentContainer.frame.height) * 0.5)
    contentContainer.frame.origin = CGPoint(x: offsetX, y: offsetY)
    let zoomed = scrollView.zoomScale > 1.01
    if zoomed != lastReportedZoomed {
      lastReportedZoomed = zoomed
      onZoomChanged(["zoomed": zoomed])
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
  }

  func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
    guard !isLoadingDrawing else { return }
    onPencilTouch([:])
    PencilCanvasManager.shared.focus(self, showPicker: true)
    let canonical = PencilGeometry.rescale(canvasView.drawing, from: drawingScale, to: 1)
    PencilNoteStore.shared.cacheDrawing(canonical, sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    broadcastCurrentDrawing()
    scheduleSave()
  }

  private func scheduleSave() {
    saveWorkItem?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.saveWorkItem = nil
      PencilNoteStore.shared.saveDrawing(
        PencilGeometry.rescale(self.canvasView.drawing, from: self.drawingScale, to: 1),
        sessionKey: self.sessionKey, roleId: self.roleId, pageKey: self.pageKey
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
      sessionKey: sessionKey, roleId: roleId, pageKey: pageKey, sync: true
    )
  }
}

public class LocalDmPencilKitModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LocalDmPencilKit")

    AsyncFunction("setToolPickerVisible") { (visible: Bool) in
      DispatchQueue.main.async { PencilCanvasManager.shared.setToolPickerVisible(visible) }
    }
    AsyncFunction("undo") { (pageKey: String?) in
      DispatchQueue.main.async { PencilCanvasManager.shared.undo(pageKey: pageKey) }
    }
    AsyncFunction("redo") { (pageKey: String?) in
      DispatchQueue.main.async { PencilCanvasManager.shared.redo(pageKey: pageKey) }
    }
    AsyncFunction("clearPage") { (sessionKey: String, roleId: String, pageKey: String?) in
      DispatchQueue.main.async {
        PencilCanvasManager.shared.clearPage(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
      }
    }
    AsyncFunction("clearSession") { (keepSessionKey: String?) in
      PencilNoteStore.shared.clearOtherSessions(keeping: keepSessionKey)
    }
    AsyncFunction("preloadImages") { (urls: [String], deviceHeader: String?, secretHeader: String?) in
      PencilImageCache.shared.preload(urls: urls, deviceHeader: deviceHeader, secretHeader: secretHeader)
    }

    View(LocalDmPencilKitCanvasView.self) {
      Events("onReady", "onZoomChanged", "onTap", "onLongPress", "onPencilTouch", "onDismissDragUpdate", "onDismissDragEnd")

      Prop("sessionKey") { (view: LocalDmPencilKitCanvasView, v: String) in view.sessionKey = v }
      Prop("roleId") { (view: LocalDmPencilKitCanvasView, v: String) in view.roleId = v }
      Prop("pageKey") { (view: LocalDmPencilKitCanvasView, v: String) in view.nextPageKey = v }
      Prop("imageUrl") { (view: LocalDmPencilKitCanvasView, v: String?) in view.nextImageUrl = v ?? "" }
      Prop("deviceHeader") { (view: LocalDmPencilKitCanvasView, v: String?) in view.nextDeviceHeader = v ?? "" }
      Prop("secretHeader") { (view: LocalDmPencilKitCanvasView, v: String?) in view.nextSecretHeader = v ?? "" }
      Prop("backgroundStyle") { (view: LocalDmPencilKitCanvasView, v: String?) in view.nextBackgroundStyle = v ?? "" }
      Prop("nightMode") { (view: LocalDmPencilKitCanvasView, v: String?) in view.nextNightMode = v ?? "off" }
      Prop("zoomEnabled") { (view: LocalDmPencilKitCanvasView, v: Bool?) in view.nextZoomEnabled = v ?? true }
      Prop("tapEnabled") { (view: LocalDmPencilKitCanvasView, v: Bool?) in view.nextTapEnabled = v ?? false }
      Prop("longPressEnabled") { (view: LocalDmPencilKitCanvasView, v: Bool?) in view.nextLongPressEnabled = v ?? false }
      Prop("dismissEnabled") { (view: LocalDmPencilKitCanvasView, v: Bool?) in view.nextDismissEnabled = v ?? false }
      Prop("showToolPicker") { (view: LocalDmPencilKitCanvasView, v: Bool?) in view.nextShowToolPicker = v ?? false }

      OnViewDidUpdateProps { (view: LocalDmPencilKitCanvasView) in
        view.commitProps()
      }
    }
  }
}
