// Ported from apps/tablet/ios/Runner/PencilCanvasPlugin.swift to Expo Modules API.

import CoreImage
import ExpoModulesCore
import PencilKit
import UIKit

final class PencilNoteStore {
  static let shared = PencilNoteStore()

  private let fileManager = FileManager.default
  private let ioQueue = DispatchQueue(label: "localdm.pencilkit.store", qos: .utility)
  private let lock = NSLock()
  private var memoryCache: [String: PKDrawing] = [:]
  private var loadedKeys: Set<String> = []
  private var loadingKeys: Set<String> = []
  private var clearEpochByKey: [String: UInt64] = [:]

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
    lock.lock()
    memoryCache[key] = drawing
    loadedKeys.insert(key)
    lock.unlock()
  }

  /// 线程安全的 0ms 内存快速读取：未命中时先返回空画布并后台读盘，读完后与新落笔安全合并。
  func loadDrawing(
    sessionKey: String,
    roleId: String,
    pageKey: String,
    onAsyncLoaded: ((PKDrawing) -> Void)? = nil
  ) -> PKDrawing {
    let key = cacheKey(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    lock.lock()
    if loadedKeys.contains(key) {
      let hit = memoryCache[key] ?? PKDrawing()
      lock.unlock()
      return hit
    }
    let immediate = memoryCache[key] ?? PKDrawing()
    if loadingKeys.contains(key) {
      lock.unlock()
      return immediate
    }
    loadingKeys.insert(key)
    let epoch = clearEpochByKey[key] ?? 0
    lock.unlock()

    let url = fileURL(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    ioQueue.async { [weak self] in
      guard let self else { return }
      let diskDrawing: PKDrawing
      if let data = try? Data(contentsOf: url), !data.isEmpty, let parsed = try? PKDrawing(data: data) {
        diskDrawing = parsed
      } else {
        diskDrawing = PKDrawing()
      }

      self.lock.lock()
      self.loadingKeys.remove(key)
      guard (self.clearEpochByKey[key] ?? 0) == epoch else {
        self.lock.unlock()
        return
      }
      self.loadedKeys.insert(key)
      let merged: PKDrawing
      if let current = self.memoryCache[key], !current.strokes.isEmpty {
        merged = diskDrawing.strokes.isEmpty ? current : diskDrawing.appending(current)
      } else {
        merged = diskDrawing
      }
      self.memoryCache[key] = merged
      self.lock.unlock()

      if !diskDrawing.strokes.isEmpty, let onAsyncLoaded {
        DispatchQueue.main.async {
          onAsyncLoaded(merged)
        }
      }
    }

    return immediate
  }

  func preloadDrawings(sessionKey: String, roleId: String, pageKeys: [String]) {
    let uniqueKeys = Array(NSOrderedSet(array: pageKeys.filter { !$0.isEmpty }).array.compactMap { $0 as? String }.prefix(16))
    guard !uniqueKeys.isEmpty else { return }
    ioQueue.async { [weak self] in
      guard let self else { return }
      for pageKey in uniqueKeys {
        let key = self.cacheKey(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
        self.lock.lock()
        let alreadyHandled = self.loadedKeys.contains(key) || self.loadingKeys.contains(key)
        let epoch = self.clearEpochByKey[key] ?? 0
        self.lock.unlock()
        if alreadyHandled { continue }

        let url = self.fileURL(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
        let diskDrawing: PKDrawing
        if let data = try? Data(contentsOf: url), !data.isEmpty, let parsed = try? PKDrawing(data: data) {
          diskDrawing = parsed
        } else {
          diskDrawing = PKDrawing()
        }

        self.lock.lock()
        guard (self.clearEpochByKey[key] ?? 0) == epoch else {
          self.lock.unlock()
          continue
        }
        self.loadedKeys.insert(key)
        if let current = self.memoryCache[key], !current.strokes.isEmpty {
          if !diskDrawing.strokes.isEmpty {
            self.memoryCache[key] = diskDrawing.appending(current)
          }
        } else if !diskDrawing.strokes.isEmpty {
          self.memoryCache[key] = diskDrawing
        }
        self.lock.unlock()
      }
    }
  }

  func saveDrawing(_ drawing: PKDrawing, sessionKey: String, roleId: String, pageKey: String, sync: Bool = false) {
    let key = cacheKey(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    let data = drawing.dataRepresentation()
    let isEmpty = drawing.strokes.isEmpty
    let url = fileURL(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)

    lock.lock()
    memoryCache[key] = drawing
    loadedKeys.insert(key)
    let epoch = clearEpochByKey[key] ?? 0
    lock.unlock()

    let work = {
      self.lock.lock()
      let stillCurrent = (self.clearEpochByKey[key] ?? 0) == epoch
      self.lock.unlock()
      guard stillCurrent else { return }
      let dir = url.deletingLastPathComponent()
      try? self.fileManager.createDirectory(at: dir, withIntermediateDirectories: true)
      if isEmpty {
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

    lock.lock()
    memoryCache.removeValue(forKey: key)
    loadedKeys.insert(key)
    clearEpochByKey[key, default: 0] &+= 1
    lock.unlock()

    ioQueue.async {
      try? self.fileManager.removeItem(at: url)
    }
  }

  func clearOtherSessions(keeping keepSessionKey: String?) {
    let keepName = keepSessionKey.map { sanitize($0) }
    lock.lock()
    if let keepName = keepName {
      memoryCache = memoryCache.filter { $0.key.hasPrefix("\(keepName)|") }
      loadedKeys = Set(loadedKeys.filter { $0.hasPrefix("\(keepName)|") })
      for k in clearEpochByKey.keys where !k.hasPrefix("\(keepName)|") {
        clearEpochByKey[k, default: 0] &+= 1
      }
    } else {
      memoryCache.removeAll()
      loadedKeys.removeAll()
      for k in clearEpochByKey.keys {
        clearEpochByKey[k, default: 0] &+= 1
      }
    }
    lock.unlock()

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

enum PencilGeometry {
  static let canonicalWidth: CGFloat = 1000

  static func scale(forCanvasWidth width: CGFloat) -> CGFloat {
    width / canonicalWidth
  }

  static func rescale(_ drawing: PKDrawing, from: CGFloat, to: CGFloat) -> PKDrawing {
    guard from > 0, to > 0, abs(to - from) > 0.0001 else { return drawing }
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
  private let filteredCache = NSCache<NSString, UIImage>()
  private let preloadQueue = DispatchQueue(label: "localdm.pencilkit.preload", qos: .utility)

  init() {
    cache.countLimit = 60
    cache.totalCostLimit = 128 * 1024 * 1024
    filteredCache.countLimit = 80
    filteredCache.totalCostLimit = 160 * 1024 * 1024
  }

  func image(for key: String) -> UIImage? {
    cache.object(forKey: key as NSString)
  }

  func set(_ image: UIImage, for key: String) {
    let cost = image.cgImage.map { $0.bytesPerRow * $0.height } ?? Int(image.size.width * image.size.height * 4)
    cache.setObject(image, forKey: key as NSString, cost: max(0, cost))
  }

  func filteredImage(for urlString: String, nightMode: String) -> UIImage? {
    if nightMode != "dim" && nightMode != "invert" {
      return image(for: urlString)
    }
    let fKey = "\(urlString)|\(nightMode)" as NSString
    return filteredCache.object(forKey: fKey)
  }

  func setFiltered(_ image: UIImage, for urlString: String, nightMode: String) {
    guard nightMode == "dim" || nightMode == "invert" else { return }
    let fKey = "\(urlString)|\(nightMode)" as NSString
    let cost = image.cgImage.map { $0.bytesPerRow * $0.height } ?? Int(image.size.width * image.size.height * 4)
    filteredCache.setObject(image, forKey: fKey, cost: max(0, cost))
  }

  func preload(urls: [String], deviceHeader: String?, secretHeader: String?) {
    let limited = Array(urls.prefix(48))
    preloadQueue.async { [weak self] in
      guard let self else { return }
      for urlString in limited {
        if self.image(for: urlString) != nil { continue }
        guard let url = URL(string: urlString) else { continue }
        if url.isFileURL {
          if let img = UIImage(contentsOfFile: url.path) {
            self.set(img, for: urlString)
          }
          continue
        }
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
  private let filterQueue = DispatchQueue(label: "localdm.pencilkit.filter", qos: .userInitiated, attributes: .concurrent)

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

  func applyAsync(mode: String, urlString: String, to image: UIImage, completion: @escaping (UIImage) -> Void) {
    if mode != "dim" && mode != "invert" {
      completion(image)
      return
    }
    if let cached = PencilImageCache.shared.filteredImage(for: urlString, nightMode: mode) {
      completion(cached)
      return
    }
    filterQueue.async { [weak self] in
      guard let self else { return }
      let filtered = self.apply(mode: mode, to: image)
      if !urlString.isEmpty {
        PencilImageCache.shared.setFiltered(filtered, for: urlString, nightMode: mode)
      }
      DispatchQueue.main.async {
        completion(filtered)
      }
    }
  }
}

final class PencilCanvasManager: NSObject, PKToolPickerObserver {
  static let shared = PencilCanvasManager()
  let toolPicker = PKToolPicker()
  private(set) var toolPickerVisible = false
  private var userDismissedToolPicker = false
  private var activeViews = NSHashTable<LocalDmPencilKitCanvasView>.weakObjects()
  private weak var focusedView: LocalDmPencilKitCanvasView?
  private var lastSelectedTool: PKTool?

  override init() {
    super.init()
    toolPicker.addObserver(self)
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleAppLifecycleFlush),
      name: UIApplication.willResignActiveNotification,
      object: nil
    )
    NotificationCenter.default.addObserver(
      self,
      selector: #selector(handleAppLifecycleFlush),
      name: UIApplication.willTerminateNotification,
      object: nil
    )
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
  }

  @objc private func handleAppLifecycleFlush() {
    for view in activeViews.allObjects {
      view.flushSaveSynchronously()
    }
  }

  func register(_ view: LocalDmPencilKitCanvasView) {
    activeViews.add(view)
    if view.isInteractive {
      if let tool = lastSelectedTool { view.applyTool(tool) }
      if toolPickerVisible && !userDismissedToolPicker {
        focus(view, showPicker: true)
      }
    }
  }

  func unregister(_ view: LocalDmPencilKitCanvasView) {
    activeViews.remove(view)
    if focusedView === view {
      focusedView = activeViews.allObjects.last(where: { $0.isInteractive })
    }
  }

  func focus(_ view: LocalDmPencilKitCanvasView, showPicker: Bool) {
    guard view.isInteractive else { return }
    focusedView = view
    if showPicker { userDismissedToolPicker = false }
    toolPickerVisible = showPicker
    view.attachToolPicker(toolPicker, visible: showPicker)
  }

  /// 多画布（如双页摊开）落笔无缝接管焦点：仅在用户未主动收起工具栏时保持或开启工具栏，避免无故弹窗闪烁。
  func focusOnStroke(_ view: LocalDmPencilKitCanvasView) {
    guard view.isInteractive else { return }
    let shouldShow = !userDismissedToolPicker
    if focusedView !== view || (shouldShow && !toolPickerVisible) {
      focusedView = view
      if shouldShow { toolPickerVisible = true }
      view.attachToolPicker(toolPicker, visible: toolPickerVisible)
    }
  }

  func setToolPickerVisible(_ visible: Bool) {
    userDismissedToolPicker = !visible
    toolPickerVisible = visible
    if visible {
      let target = (focusedView?.isInteractive == true ? focusedView : nil)
        ?? activeViews.allObjects.last(where: { $0.isInteractive })
      target?.attachToolPicker(toolPicker, visible: true)
    } else {
      for view in activeViews.allObjects where view.isInteractive {
        view.attachToolPicker(toolPicker, visible: false)
      }
    }
  }

  func undo(pageKey: String?) { targetView(pageKey: pageKey)?.performUndo() }
  func redo(pageKey: String?) { targetView(pageKey: pageKey)?.performRedo() }
  func resetZoom(pageKey: String?) { targetView(pageKey: pageKey)?.resetZoomScale() }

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
      if let focused = focusedView, focused.isInteractive, focused.pageKey == key { return focused }
      if let match = activeViews.allObjects.first(where: { $0.isInteractive && $0.pageKey == key }) { return match }
    }
    if let focused = focusedView, focused.isInteractive { return focused }
    return activeViews.allObjects.last(where: { $0.isInteractive })
  }

  func toolPickerSelectedToolDidChange(_ toolPicker: PKToolPicker) {
    lastSelectedTool = toolPicker.selectedTool
    for view in activeViews.allObjects where view.isInteractive {
      view.applyTool(toolPicker.selectedTool)
    }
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
  private let previewDrawingView = UIImageView()
  private let canvasView = PKCanvasView()

  var sessionKey: String = "default"
  var roleId: String = "default"
  private(set) var pageKey: String = "page_1"
  private(set) var isInteractive: Bool = true
  var nextPageKey: String = "page_1"
  var nextImageUrl: String = ""
  var nextPlaceholderUrl: String = ""
  var nextDeviceHeader: String = ""
  var nextSecretHeader: String = ""
  var nextBackgroundStyle: String = ""
  var nextNightMode: String = "off"
  var nextZoomEnabled: Bool = true
  var nextTapEnabled: Bool = false
  var nextLongPressEnabled: Bool = false
  var nextDismissEnabled: Bool = false
  var nextShowToolPicker: Bool = false
  var nextInteractive: Bool = true
  var nextContentFit: String = "contain"
  var nextAspectRatio: Double = 0

  private var imageUrl: String = ""
  private var placeholderUrl: String = ""
  private var deviceHeader: String = ""
  private var secretHeader: String = ""
  private var backgroundStyle: String = ""
  private var nightMode: String = "off"
  private var zoomEnabled: Bool = true
  private var contentFit: String = "contain"
  private var explicitAspectRatio: CGFloat = 0
  private var lastShowToolPicker: Bool = false
  private var rawImage: UIImage?
  private var contentAspect: CGFloat = 1.0 / sqrt(2.0)
  private var currentTask: URLSessionDataTask?
  private var saveWorkItem: DispatchWorkItem?
  private var isLoadingDrawing = false
  private var lastReportedZoomed = false
  private var drawingScale: CGFloat = 1
  private var lastCanonicalDrawing = PKDrawing()
  private var lastLayoutBoundsSize: CGSize = .zero
  private var lastLayoutAspect: CGFloat = 0
  private var lastLayoutContentFit: String = ""
  private var lastAppliedZoomContentScale: CGFloat = 1.0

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

    previewDrawingView.contentMode = .scaleToFill
    previewDrawingView.isUserInteractionEnabled = false
    previewDrawingView.isHidden = true
    previewDrawingView.backgroundColor = .clear
    contentContainer.addSubview(previewDrawingView)

    canvasView.delegate = self
    canvasView.isOpaque = false
    canvasView.backgroundColor = .clear
    canvasView.isScrollEnabled = false
    canvasView.bounces = false
    canvasView.drawingPolicy = .pencilOnly
    contentContainer.addSubview(canvasView)
  }

  private func setupGestures() {
    let fingerOnly = [NSNumber(value: UITouch.TouchType.direct.rawValue)]

    undoTap.addTarget(self, action: #selector(handleTwoFingerTap))
    undoTap.numberOfTouchesRequired = 2
    undoTap.allowedTouchTypes = fingerOnly
    undoTap.cancelsTouchesInView = false
    undoTap.delegate = self
    scrollView.addGestureRecognizer(undoTap)

    redoTap.addTarget(self, action: #selector(handleThreeFingerTap))
    redoTap.numberOfTouchesRequired = 3
    redoTap.allowedTouchTypes = fingerOnly
    redoTap.cancelsTouchesInView = false
    redoTap.delegate = self
    scrollView.addGestureRecognizer(redoTap)
    undoTap.require(toFail: redoTap)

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
      placeholderUrl: nextPlaceholderUrl,
      deviceHeader: nextDeviceHeader,
      secretHeader: nextSecretHeader,
      backgroundStyle: nextBackgroundStyle,
      nightMode: nextNightMode,
      zoomEnabled: nextZoomEnabled,
      tapEnabled: nextTapEnabled,
      longPressEnabled: nextLongPressEnabled,
      dismissEnabled: nextDismissEnabled,
      showToolPicker: nextShowToolPicker,
      interactive: nextInteractive,
      contentFit: nextContentFit,
      aspectRatio: nextAspectRatio
    )
  }

  func updateProps(
    sessionKey: String,
    roleId: String,
    pageKey: String,
    imageUrl: String,
    placeholderUrl: String,
    deviceHeader: String,
    secretHeader: String,
    backgroundStyle: String,
    nightMode: String,
    zoomEnabled: Bool,
    tapEnabled: Bool,
    longPressEnabled: Bool,
    dismissEnabled: Bool,
    showToolPicker: Bool,
    interactive: Bool,
    contentFit: String,
    aspectRatio: Double
  ) {
    let identityChanged = sessionKey != self.sessionKey || roleId != self.roleId || pageKey != self.pageKey
    if identityChanged {
      flushSaveSynchronously()
      self.sessionKey = sessionKey
      self.roleId = roleId
      self.pageKey = pageKey
      scrollView.zoomScale = 1.0
      syncCanvasContentScale(forZoomScale: 1.0)
      lastReportedZoomed = false
    }

    let interactiveChanged = interactive != self.isInteractive
    self.isInteractive = interactive
    applyInteractiveMode(interactive)

    self.contentFit = (contentFit == "cover") ? "cover" : "contain"
    self.explicitAspectRatio = aspectRatio > 0 ? CGFloat(aspectRatio) : 0
    if rawImage == nil && self.explicitAspectRatio > 0 {
      contentAspect = self.explicitAspectRatio
    }

    self.zoomEnabled = interactive && zoomEnabled
    scrollView.maximumZoomScale = self.zoomEnabled ? 4.0 : 1.0
    scrollView.pinchGestureRecognizer?.isEnabled = self.zoomEnabled
    if !self.zoomEnabled && scrollView.zoomScale != 1.0 {
      scrollView.zoomScale = 1.0
      syncCanvasContentScale(forZoomScale: 1.0)
    }

    singleTap.isEnabled = interactive && tapEnabled
    doubleTap.isEnabled = self.zoomEnabled
    longPress.isEnabled = interactive && longPressEnabled
    dismissPan.isEnabled = interactive && dismissEnabled
    undoTap.isEnabled = interactive
    redoTap.isEnabled = interactive

    let nightChanged = nightMode != self.nightMode
    self.nightMode = nightMode
    self.deviceHeader = deviceHeader
    self.secretHeader = secretHeader
    self.placeholderUrl = placeholderUrl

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
      rawImage = nil
      // 换页时立即切到新页缓存图或低清占位图，绝不保留上一页底图叠在新页笔迹下方
      if let cachedFull = PencilImageCache.shared.filteredImage(for: imageUrl, nightMode: nightMode)
        ?? PencilImageCache.shared.image(for: imageUrl) {
        draftPaperView.isHidden = true
        imageView.isHidden = false
        imageView.image = cachedFull
      } else if !placeholderUrl.isEmpty,
        let cachedPh = PencilImageCache.shared.filteredImage(for: placeholderUrl, nightMode: nightMode)
          ?? PencilImageCache.shared.image(for: placeholderUrl) {
        if cachedPh.size.height > 0 { contentAspect = cachedPh.size.width / cachedPh.size.height }
        draftPaperView.isHidden = true
        imageView.isHidden = false
        imageView.image = cachedPh
        layoutContent()
      } else {
        imageView.image = nil
      }
      loadRemoteImage(urlString: imageUrl)
    } else if nightChanged, let raw = rawImage {
      applyNightFilterAsync(raw: raw, forUrl: self.imageUrl, mode: nightMode)
    } else if interactiveChanged || self.contentFit != lastLayoutContentFit {
      layoutContent()
    }

    if identityChanged {
      loadSavedDrawing()
    } else if interactiveChanged {
      if isInteractive {
        applyCanonicalDrawing(lastCanonicalDrawing, clearUndo: false)
      } else {
        renderPreviewDrawing()
      }
    }

    if isInteractive && showToolPicker && !lastShowToolPicker {
      PencilCanvasManager.shared.focus(self, showPicker: true)
    }
    lastShowToolPicker = showToolPicker
  }

  private func applyInteractiveMode(_ interactive: Bool) {
    isUserInteractionEnabled = interactive
    scrollView.isUserInteractionEnabled = interactive
    canvasView.isHidden = !interactive
    canvasView.isUserInteractionEnabled = interactive
    previewDrawingView.isHidden = interactive
    if interactive {
      previewDrawingView.image = nil
    }
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    if gestureRecognizer !== canvasView.drawingGestureRecognizer && touch.type == .pencil {
      return false
    }
    return true
  }

  override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    if gestureRecognizer === dismissPan {
      guard isInteractive, scrollView.zoomScale <= 1.01 else { return false }
      let vel = dismissPan.velocity(in: self)
      return abs(vel.y) > abs(vel.x) * 1.2 && vel.y > 0
    }
    return super.gestureRecognizerShouldBegin(gestureRecognizer)
  }

  @objc private func handleSingleTap() { onTap([:]) }
  @objc private func handleLongPress(_ g: UILongPressGestureRecognizer) {
    if g.state == .began { onLongPress([:]) }
  }
  @objc private func handleDoubleTap(_ g: UITapGestureRecognizer) {
    guard zoomEnabled else { return }
    if scrollView.zoomScale > 1.01 {
      scrollView.setZoomScale(1, animated: true)
      syncCanvasContentScale(forZoomScale: 1.0)
      return
    }
    let p = g.location(in: contentContainer)
    let k: CGFloat = 2.5
    syncCanvasContentScale(forZoomScale: k)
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
  @objc private func handleTwoFingerTap() {
    guard isInteractive else { return }
    performUndo()
  }
  @objc private func handleThreeFingerTap() {
    guard isInteractive else { return }
    performRedo()
  }

  func performUndo() {
    guard isInteractive else { return }
    if canvasView.undoManager?.canUndo == true {
      canvasView.undoManager?.undo()
      updateCachedCanonicalAndBroadcast()
      scheduleSave()
    }
  }

  func performRedo() {
    guard isInteractive else { return }
    if canvasView.undoManager?.canRedo == true {
      canvasView.undoManager?.redo()
      updateCachedCanonicalAndBroadcast()
      scheduleSave()
    }
  }

  func resetZoomScale() {
    guard isInteractive else { return }
    if scrollView.zoomScale > 1.01 {
      scrollView.setZoomScale(1.0, animated: true)
    }
    syncCanvasContentScale(forZoomScale: 1.0)
  }

  func applySyncedDrawing(_ canonicalDrawing: PKDrawing) {
    applyCanonicalDrawing(canonicalDrawing, clearUndo: true)
  }

  private func applyCanonicalDrawing(_ canonicalDrawing: PKDrawing, clearUndo: Bool) {
    lastCanonicalDrawing = canonicalDrawing
    if isInteractive {
      isLoadingDrawing = true
      canvasView.drawing = PencilGeometry.rescale(canonicalDrawing, from: 1, to: drawingScale)
      if clearUndo {
        canvasView.undoManager?.removeAllActions()
      }
      isLoadingDrawing = false
    } else {
      renderPreviewDrawing()
    }
  }

  private func renderPreviewDrawing() {
    guard !isInteractive else { return }
    let targetBounds = contentContainer.bounds
    guard targetBounds.width > 1, targetBounds.height > 1, !lastCanonicalDrawing.strokes.isEmpty else {
      previewDrawingView.image = nil
      return
    }
    let scaled = PencilGeometry.rescale(lastCanonicalDrawing, from: 1, to: drawingScale)
    previewDrawingView.image = scaled.image(from: targetBounds, scale: min(UIScreen.main.scale, 2.0))
  }

  private func updateCachedCanonicalAndBroadcast() {
    let canonical = PencilGeometry.rescale(canvasView.drawing, from: drawingScale, to: 1)
    lastCanonicalDrawing = canonical
    PencilNoteStore.shared.cacheDrawing(canonical, sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    PencilCanvasManager.shared.broadcastDrawing(canonical, from: self, sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
  }

  func clearCanvas() {
    lastCanonicalDrawing = PKDrawing()
    if isInteractive {
      isLoadingDrawing = true
      canvasView.drawing = PKDrawing()
      canvasView.undoManager?.removeAllActions()
      isLoadingDrawing = false
    } else {
      previewDrawingView.image = nil
    }
  }

  func applyTool(_ tool: PKTool) { canvasView.tool = tool }

  func attachToolPicker(_ picker: PKToolPicker, visible: Bool) {
    guard isInteractive else { return }
    picker.addObserver(canvasView)
    picker.setVisible(visible, forFirstResponder: canvasView)
    if visible {
      if !canvasView.isFirstResponder { canvasView.becomeFirstResponder() }
    } else if canvasView.isFirstResponder {
      canvasView.resignFirstResponder()
    }
  }

  private func loadRemoteImage(urlString: String) {
    currentTask?.cancel()
    if let cachedFiltered = PencilImageCache.shared.filteredImage(for: urlString, nightMode: nightMode) {
      applyRawImage(cachedFiltered, preFiltered: true)
      return
    }
    if let cached = PencilImageCache.shared.image(for: urlString) {
      applyRawImage(cached, preFiltered: false)
      return
    }
    guard let url = URL(string: urlString) else { return }
    if url.isFileURL {
      let targetUrl = urlString
      let targetNight = nightMode
      DispatchQueue.global(qos: .userInitiated).async { [weak self] in
        guard let self, let img = UIImage(contentsOfFile: url.path) else { return }
        PencilImageCache.shared.set(img, for: targetUrl)
        let filtered: UIImage
        if targetNight == "dim" || targetNight == "invert" {
          filtered = NightImageFilter.shared.apply(mode: targetNight, to: img)
          PencilImageCache.shared.setFiltered(filtered, for: targetUrl, nightMode: targetNight)
        } else {
          filtered = img
        }
        DispatchQueue.main.async {
          if self.imageUrl == targetUrl {
            self.applyDecodedImage(raw: img, display: filtered, nightModeAtDecode: targetNight)
          }
        }
      }
      return
    }

    var req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 10)
    if !deviceHeader.isEmpty { req.setValue(deviceHeader, forHTTPHeaderField: "X-LocalDm-Device") }
    if !secretHeader.isEmpty { req.setValue(secretHeader, forHTTPHeaderField: "X-LocalDm-Secret") }
    let capturedUrl = urlString
    let capturedNight = nightMode
    let task = URLSession.shared.dataTask(with: req) { [weak self] data, response, _ in
      guard let self else { return }
      if (response as? HTTPURLResponse)?.statusCode == 200,
         let data, let img = UIImage(data: data) {
        PencilImageCache.shared.set(img, for: capturedUrl)
        let filtered: UIImage
        if capturedNight == "dim" || capturedNight == "invert" {
          filtered = NightImageFilter.shared.apply(mode: capturedNight, to: img)
          PencilImageCache.shared.setFiltered(filtered, for: capturedUrl, nightMode: capturedNight)
        } else {
          filtered = img
        }
        DispatchQueue.main.async {
          if self.imageUrl == capturedUrl {
            self.applyDecodedImage(raw: img, display: filtered, nightModeAtDecode: capturedNight)
          }
        }
      }
    }
    currentTask = task
    task.resume()
  }

  private func applyDecodedImage(raw: UIImage, display: UIImage, nightModeAtDecode: String) {
    rawImage = raw
    draftPaperView.isHidden = true
    imageView.isHidden = false
    if raw.size.height > 0 { contentAspect = raw.size.width / raw.size.height }
    if nightMode == nightModeAtDecode {
      imageView.image = display
    } else {
      applyNightFilterAsync(raw: raw, forUrl: imageUrl, mode: nightMode)
    }
    layoutContent()
    onReady(["pageKey": pageKey])
  }

  private func applyRawImage(_ image: UIImage, preFiltered: Bool) {
    rawImage = PencilImageCache.shared.image(for: imageUrl) ?? image
    draftPaperView.isHidden = true
    imageView.isHidden = false
    if image.size.height > 0 { contentAspect = image.size.width / image.size.height }
    if preFiltered || (nightMode != "dim" && nightMode != "invert") {
      imageView.image = image
    } else {
      if imageView.image == nil { imageView.image = image }
      applyNightFilterAsync(raw: image, forUrl: imageUrl, mode: nightMode)
    }
    layoutContent()
    onReady(["pageKey": pageKey])
  }

  private func applyNightFilterAsync(raw: UIImage, forUrl urlString: String, mode: String) {
    if mode != "dim" && mode != "invert" {
      imageView.image = raw
      return
    }
    if let cached = PencilImageCache.shared.filteredImage(for: urlString, nightMode: mode) {
      imageView.image = cached
      return
    }
    NightImageFilter.shared.applyAsync(mode: mode, urlString: urlString, to: raw) { [weak self] filtered in
      guard let self, self.imageUrl == urlString, self.nightMode == mode else { return }
      self.imageView.image = filtered
    }
  }

  private func layoutContent() {
    guard bounds.width > 1, bounds.height > 1 else { return }
    let aspect = contentAspect > 0 ? contentAspect : (1.0 / sqrt(2.0))
    let fittedW: CGFloat
    let fittedH: CGFloat
    if contentFit == "cover" {
      if bounds.width / bounds.height > aspect {
        fittedW = bounds.width
        fittedH = fittedW / aspect
      } else {
        fittedH = bounds.height
        fittedW = fittedH * aspect
      }
    } else {
      if bounds.width / bounds.height > aspect {
        fittedH = bounds.height
        fittedW = fittedH * aspect
      } else {
        fittedW = bounds.width
        fittedH = fittedW / aspect
      }
    }
    let targetSize = CGSize(width: floor(fittedW), height: floor(fittedH))
    let boundsChanged =
      abs(lastLayoutBoundsSize.width - bounds.width) > 0.5 ||
      abs(lastLayoutBoundsSize.height - bounds.height) > 0.5
    let aspectChanged = abs(lastLayoutAspect - aspect) > 0.01
    let fitChanged = lastLayoutContentFit != contentFit
    let sizeChanged = contentContainer.bounds.size != targetSize
    // 放大状态下若仅高清原图替换带来 1% 内舍入差，不重置用户缩放视角
    let containerGeometryChanged =
      boundsChanged ||
      aspectChanged ||
      fitChanged ||
      (sizeChanged && (scrollView.zoomScale <= 1.01 || contentContainer.bounds.width <= 1))

    if containerGeometryChanged {
      lastLayoutBoundsSize = bounds.size
      lastLayoutAspect = aspect
      lastLayoutContentFit = contentFit

      scrollView.zoomScale = 1.0
      syncCanvasContentScale(forZoomScale: 1.0)
      contentContainer.frame = CGRect(origin: .zero, size: targetSize)
      imageView.frame = contentContainer.bounds
      draftPaperView.frame = contentContainer.bounds
      previewDrawingView.frame = contentContainer.bounds
      canvasView.frame = contentContainer.bounds
      scrollView.contentSize = (contentFit == "cover" && !zoomEnabled) ? scrollView.bounds.size : targetSize

      let newScale = PencilGeometry.scale(forCanvasWidth: targetSize.width)
      if abs(newScale - drawingScale) > 0.0001 {
        isLoadingDrawing = true
        canvasView.drawing = PencilGeometry.rescale(lastCanonicalDrawing, from: 1, to: newScale)
        drawingScale = newScale
        canvasView.undoManager?.removeAllActions()
        isLoadingDrawing = false
      }
      if !isInteractive {
        renderPreviewDrawing()
      }
    }

    let offsetX: CGFloat
    let offsetY: CGFloat
    if contentFit == "cover" {
      offsetX = (scrollView.bounds.width - contentContainer.frame.width) * 0.5
      offsetY = (scrollView.bounds.height - contentContainer.frame.height) * 0.5
    } else {
      offsetX = max(0, (scrollView.bounds.width - contentContainer.frame.width) * 0.5)
      offsetY = max(0, (scrollView.bounds.height - contentContainer.frame.height) * 0.5)
    }
    contentContainer.frame.origin = CGPoint(x: offsetX, y: offsetY)
  }

  private func syncCanvasContentScale(forZoomScale scale: CGFloat) {
    let clamped = zoomEnabled ? min(max(scale, 1.0), 4.0) : 1.0
    if abs(clamped - lastAppliedZoomContentScale) > 0.05 || (clamped <= 1.01 && lastAppliedZoomContentScale != 1.0) {
      let targetFactor = (clamped <= 1.01 ? 1.0 : clamped) * UIScreen.main.scale
      lastAppliedZoomContentScale = clamped <= 1.01 ? 1.0 : clamped
      canvasView.contentScaleFactor = targetFactor
      canvasView.setNeedsDisplay()
    }
  }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? { zoomEnabled ? contentContainer : nil }

  func scrollViewDidZoom(_ scrollView: UIScrollView) {
    let offsetX: CGFloat
    let offsetY: CGFloat
    if contentFit == "cover" {
      offsetX = (scrollView.bounds.width - contentContainer.frame.width) * 0.5
      offsetY = (scrollView.bounds.height - contentContainer.frame.height) * 0.5
    } else {
      offsetX = max(0, (scrollView.bounds.width - contentContainer.frame.width) * 0.5)
      offsetY = max(0, (scrollView.bounds.height - contentContainer.frame.height) * 0.5)
    }
    contentContainer.frame.origin = CGPoint(x: offsetX, y: offsetY)
    let zoomed = scrollView.zoomScale > 1.01
    if !zoomed {
      syncCanvasContentScale(forZoomScale: 1.0)
    }
    if zoomed != lastReportedZoomed {
      lastReportedZoomed = zoomed
      onZoomChanged(["zoomed": zoomed])
    }
  }

  func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
    syncCanvasContentScale(forZoomScale: scale)
  }

  private func loadSavedDrawing() {
    let expectedSession = sessionKey
    let expectedRole = roleId
    let expectedPage = pageKey
    let initial = PencilNoteStore.shared.loadDrawing(
      sessionKey: expectedSession,
      roleId: expectedRole,
      pageKey: expectedPage
    ) { [weak self] loadedDrawing in
      guard let self else { return }
      guard self.matches(sessionKey: expectedSession, roleId: expectedRole, pageKey: expectedPage) else { return }
      self.applyCanonicalDrawing(loadedDrawing, clearUndo: true)
    }
    applyCanonicalDrawing(initial, clearUndo: true)
  }

  func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
    guard !isLoadingDrawing, isInteractive else { return }
    onPencilTouch([:])
    PencilCanvasManager.shared.focusOnStroke(self)
    updateCachedCanonicalAndBroadcast()
    scheduleSave()
  }

  private func scheduleSave() {
    saveWorkItem?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.saveWorkItem = nil
      let canonical = PencilGeometry.rescale(self.canvasView.drawing, from: self.drawingScale, to: 1)
      self.lastCanonicalDrawing = canonical
      PencilNoteStore.shared.saveDrawing(
        canonical,
        sessionKey: self.sessionKey, roleId: self.roleId, pageKey: self.pageKey
      )
    }
    saveWorkItem = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2, execute: work)
  }

  func flushSaveSynchronously() {
    guard saveWorkItem != nil else { return }
    saveWorkItem?.cancel()
    saveWorkItem = nil
    PencilNoteStore.shared.saveDrawing(
      lastCanonicalDrawing,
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
    AsyncFunction("preloadDrawings") { (sessionKey: String, roleId: String, pageKeys: [String]) in
      PencilNoteStore.shared.preloadDrawings(sessionKey: sessionKey, roleId: roleId, pageKeys: pageKeys)
    }
    AsyncFunction("resetZoom") { (pageKey: String?) in
      DispatchQueue.main.async { PencilCanvasManager.shared.resetZoom(pageKey: pageKey) }
    }

    View(LocalDmPencilKitCanvasView.self) {
      Events("onReady", "onZoomChanged", "onTap", "onLongPress", "onPencilTouch", "onDismissDragUpdate", "onDismissDragEnd")

      Prop("sessionKey") { (view: LocalDmPencilKitCanvasView, v: String) in view.sessionKey = v }
      Prop("roleId") { (view: LocalDmPencilKitCanvasView, v: String) in view.roleId = v }
      Prop("pageKey") { (view: LocalDmPencilKitCanvasView, v: String) in view.nextPageKey = v }
      Prop("imageUrl") { (view: LocalDmPencilKitCanvasView, v: String?) in view.nextImageUrl = v ?? "" }
      Prop("placeholderUrl") { (view: LocalDmPencilKitCanvasView, v: String?) in view.nextPlaceholderUrl = v ?? "" }
      Prop("deviceHeader") { (view: LocalDmPencilKitCanvasView, v: String?) in view.nextDeviceHeader = v ?? "" }
      Prop("secretHeader") { (view: LocalDmPencilKitCanvasView, v: String?) in view.nextSecretHeader = v ?? "" }
      Prop("backgroundStyle") { (view: LocalDmPencilKitCanvasView, v: String?) in view.nextBackgroundStyle = v ?? "" }
      Prop("nightMode") { (view: LocalDmPencilKitCanvasView, v: String?) in view.nextNightMode = v ?? "off" }
      Prop("zoomEnabled") { (view: LocalDmPencilKitCanvasView, v: Bool?) in view.nextZoomEnabled = v ?? true }
      Prop("tapEnabled") { (view: LocalDmPencilKitCanvasView, v: Bool?) in view.nextTapEnabled = v ?? false }
      Prop("longPressEnabled") { (view: LocalDmPencilKitCanvasView, v: Bool?) in view.nextLongPressEnabled = v ?? false }
      Prop("dismissEnabled") { (view: LocalDmPencilKitCanvasView, v: Bool?) in view.nextDismissEnabled = v ?? false }
      Prop("showToolPicker") { (view: LocalDmPencilKitCanvasView, v: Bool?) in view.nextShowToolPicker = v ?? false }
      Prop("interactive") { (view: LocalDmPencilKitCanvasView, v: Bool?) in view.nextInteractive = v ?? true }
      Prop("contentFit") { (view: LocalDmPencilKitCanvasView, v: String?) in view.nextContentFit = v ?? "contain" }
      Prop("aspectRatio") { (view: LocalDmPencilKitCanvasView, v: Double?) in view.nextAspectRatio = v ?? 0 }

      OnViewDidUpdateProps { (view: LocalDmPencilKitCanvasView) in
        view.commitProps()
      }
    }
  }
}
