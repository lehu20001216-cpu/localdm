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
  private var waiters: [String: [(PKDrawing) -> Void]] = [:]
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

  // A prefetch and a newly visible canvas must share one read, not append the same file twice.
  func loadDrawing(sessionKey: String, roleId: String, pageKey: String, ready: ((PKDrawing) -> Void)? = nil) {
    let key = cacheKey(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    lock.lock()
    if loadedKeys.contains(key) {
      let drawing = memoryCache[key] ?? PKDrawing()
      lock.unlock()
      ready?(drawing)
      return
    }
    let started = waiters[key] != nil
    if !started { waiters[key] = [] }
    if let ready { waiters[key]?.append(ready) }
    let epoch = clearEpochByKey[key, default: 0]
    clearEpochByKey[key] = epoch
    lock.unlock()
    if started { return }

    let url = fileURL(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    ioQueue.async { [weak self] in
      guard let self else { return }
      let data = try? Data(contentsOf: url)
      let drawing = data.flatMap { try? PKDrawing(data: $0) } ?? PKDrawing()
      self.lock.lock()
      guard self.clearEpochByKey[key] == epoch else {
        self.lock.unlock()
        return
      }
      if !self.loadedKeys.contains(key) {
        self.memoryCache[key] = drawing
        self.loadedKeys.insert(key)
      }
      let callbacks = self.waiters.removeValue(forKey: key) ?? []
      self.lock.unlock()
      if callbacks.isEmpty { return }
      DispatchQueue.main.async {
        self.lock.lock()
        let current = self.memoryCache[key] ?? PKDrawing()
        let valid = self.clearEpochByKey[key] == epoch
        self.lock.unlock()
        if valid { callbacks.forEach { $0(current) } }
      }
    }
  }

  func preloadDrawings(sessionKey: String, roleId: String, pageKeys: [String]) {
    for key in pageKeys.lazy.filter({ !$0.isEmpty }).prefix(16) {
      loadDrawing(sessionKey: sessionKey, roleId: roleId, pageKey: key)
    }
  }

  // Read only the role page; pending saves, undo and clears are newer than the disk copy.
  func drawingForPdf(sessionKey: String, roleId: String, page: Int) throws -> PKDrawing {
    let pageKey = "role_\(page)"
    let key = cacheKey(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    return try ioQueue.sync {
      lock.lock()
      let loaded = loadedKeys.contains(key)
      let cached = memoryCache[key]
      lock.unlock()
      if loaded { return cached ?? PKDrawing() }
      let url = fileURL(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
      if !fileManager.fileExists(atPath: url.path) { return PKDrawing() }
      return try PKDrawing(data: Data(contentsOf: url))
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
    waiters.removeValue(forKey: key)
    loadedKeys.insert(key)
    clearEpochByKey[key, default: 0] &+= 1
    lock.unlock()

    ioQueue.async {
      try? self.fileManager.removeItem(at: url)
    }
  }

  func annotatedPageKeys(sessionKey: String, roleId: String, completion: @escaping ([String]) -> Void) {
    let safeSession = sanitize(sessionKey)
    let safeRole = sanitize(roleId)
    let prefix = "\(safeSession)|\(safeRole)|"
    let roleDir = rootDirectory
      .appendingPathComponent(safeSession, isDirectory: true)
      .appendingPathComponent(safeRole, isDirectory: true)

    ioQueue.async { [weak self] in
      guard let self else {
        completion([])
        return
      }
      self.lock.lock()
      let loadedSnapshot = self.loadedKeys
      let memorySnapshot = self.memoryCache
      self.lock.unlock()

      var annotated = Set<String>()
      var handledPageKeys = Set<String>()

      for key in loadedSnapshot where key.hasPrefix(prefix) {
        let pageKey = String(key.dropFirst(prefix.count))
        guard !pageKey.isEmpty else { continue }
        handledPageKeys.insert(pageKey)
        if let drawing = memorySnapshot[key], !drawing.strokes.isEmpty {
          annotated.insert(pageKey)
        }
      }

      if let entries = try? self.fileManager.contentsOfDirectory(
        at: roleDir,
        includingPropertiesForKeys: [.fileSizeKey],
        options: [.skipsHiddenFiles]
      ) {
        for entry in entries where entry.pathExtension == "pkdrawing" {
          let pageKey = entry.deletingPathExtension().lastPathComponent
          guard !pageKey.isEmpty, !handledPageKeys.contains(pageKey) else { continue }
          if let data = try? Data(contentsOf: entry),
             !data.isEmpty,
             let drawing = try? PKDrawing(data: data),
             !drawing.strokes.isEmpty {
            annotated.insert(pageKey)
          }
        }
      }

      completion(annotated.sorted())
    }
  }

  func clearOtherSessions(keeping keepSessionKey: String?) {
    let keepName = keepSessionKey.map { sanitize($0) }
    lock.lock()
    if let keepName = keepName {
      memoryCache = memoryCache.filter { $0.key.hasPrefix("\(keepName)|") }
      loadedKeys = Set(loadedKeys.filter { $0.hasPrefix("\(keepName)|") })
      for k in clearEpochByKey.keys where !k.hasPrefix("\(keepName)|") {
        waiters.removeValue(forKey: k)
        clearEpochByKey[k, default: 0] &+= 1
      }
    } else {
      memoryCache.removeAll()
      loadedKeys.removeAll()
      for k in clearEpochByKey.keys {
        waiters.removeValue(forKey: k)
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
  var onHistoryStateChanged: ((_ sessionKey: String, _ roleId: String, _ pageKey: String, _ canUndo: Bool, _ canRedo: Bool) -> Void)?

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

  func historyState(sessionKey: String, roleId: String, pageKey: String?) -> [String: Bool] {
    let key = (pageKey?.isEmpty == false) ? pageKey! : (focusedView?.pageKey ?? "")
    guard !key.isEmpty else { return ["canUndo": false, "canRedo": false] }
    let state = PageInkHistory.shared.historyState(InkPage(session: sessionKey, role: roleId, page: key))
    return ["canUndo": state.canUndo, "canRedo": state.canRedo]
  }

  func notifyHistoryChanged(sessionKey: String, roleId: String, pageKey: String) {
    let state = PageInkHistory.shared.historyState(InkPage(session: sessionKey, role: roleId, page: pageKey))
    onHistoryStateChanged?(sessionKey, roleId, pageKey, state.canUndo, state.canRedo)
  }

  func clearPage(sessionKey: String, roleId: String, pageKey: String?) {
    let key = (pageKey?.isEmpty == false) ? pageKey! : (focusedView?.pageKey ?? "")
    guard !key.isEmpty else { return }
    PageInkHistory.shared.clear(InkPage(session: sessionKey, role: roleId, page: key))
    PencilNoteStore.shared.clearPage(sessionKey: sessionKey, roleId: roleId, pageKey: key)
    for view in activeViews.allObjects where view.matches(sessionKey: sessionKey, roleId: roleId, pageKey: key) {
      view.clearCanvas()
    }
    notifyHistoryChanged(sessionKey: sessionKey, roleId: roleId, pageKey: key)
  }

  func broadcastDrawing(_ canonicalDrawing: PKDrawing, from sender: LocalDmPencilKitCanvasView, sessionKey: String, roleId: String, pageKey: String) {
    for view in activeViews.allObjects where view !== sender && view.matches(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey) {
      view.applySyncedDrawing(canonicalDrawing)
    }
  }

  private func targetView(pageKey: String?) -> LocalDmPencilKitCanvasView? {
    if let key = pageKey, !key.isEmpty {
      if let focused = focusedView, focused.isInteractive, focused.pageKey == key { return focused }
      return activeViews.allObjects.first(where: { $0.isInteractive && $0.pageKey == key })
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
  let onEdgePage = EventDispatcher()
  let onLongPress = EventDispatcher()
  let onPencilTouch = EventDispatcher()
  let onSecondFingerCancellation = EventDispatcher()
  let onDismissDragUpdate = EventDispatcher()
  let onDismissDragEnd = EventDispatcher()
  let onHistoryChanged = EventDispatcher()
  let onDrawingPresenceChanged = EventDispatcher()

  private let scrollView = UIScrollView()
  private let contentContainer = UIView()
  private let imageView = UIImageView()
  private let draftPaperView = DraftPaperBackgroundView()
  private let previewDrawingView = UIImageView()
  private let canvasView = PageCanvas()
  private let contacts = PencilContacts(target: nil, action: nil)
  private let line = PencilLineHold()
  private let edgePan = UIPanGestureRecognizer()
  private var dragOrigin: CGFloat = 0
  private var dragZoom: CGFloat = 1
  private var dragPinched = false
  private var inkLoaded = false
  private var toolDown = false
  private var pencilDown = false
  private var rejectFingerSequence = false
  private var fingerDrawing = false
  private var strokeStart: PKDrawing?
  private var snapPending = false
  private var displayedDrawing = PKDrawing()
  private var inkPage: InkPage { InkPage(session: sessionKey, role: roleId, page: pageKey) }
  var nextSessionKey = "default"
  var nextRoleId = "default"
  var nextFingerDrawing = false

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
  private var lastReportedHasStrokes: Bool? = nil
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

  override func willMove(toWindow newWindow: UIWindow?) {
    if newWindow == nil {
      finishStroke()
      flushSaveSynchronously()
    }
    super.willMove(toWindow: newWindow)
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
    canvasView.drawingGestureRecognizer.addTarget(self, action: #selector(observeInk(_:)))
    contentContainer.addSubview(canvasView)
  }

  private func setupGestures() {
    let fingerOnly = [NSNumber(value: UITouch.TouchType.direct.rawValue)]

    contacts.cancelsTouchesInView = false
    contacts.delaysTouchesEnded = false
    contacts.changed = { [weak self] count, pencil in
      self?.contactCountChanged(count, pencil: pencil)
    }
    scrollView.addGestureRecognizer(contacts)
    edgePan.addTarget(self, action: #selector(handleEdgePan(_:)))
    edgePan.delegate = self
    edgePan.allowedTouchTypes = fingerOnly
    edgePan.cancelsTouchesInView = false
    scrollView.addGestureRecognizer(edgePan)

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
      sessionKey: nextSessionKey,
      roleId: nextRoleId,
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
      finishStroke()
      flushSaveSynchronously()
      rejectFingerSequence = false
      inkLoaded = false
      canvasView.drawingGestureRecognizer.isEnabled = false
      self.sessionKey = sessionKey
      self.roleId = roleId
      self.pageKey = pageKey
      scrollView.zoomScale = 1.0
      syncCanvasContentScale(forZoomScale: 1.0)
      lastReportedZoomed = false
      lastReportedHasStrokes = nil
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

    let allowFinger = interactive && self.zoomEnabled && nextFingerDrawing
    if fingerDrawing != allowFinger {
      if rejectFingerSequence {
        rejectFingerSequence = false
        canvasView.drawingGestureRecognizer.isEnabled = inkLoaded
      }
      fingerDrawing = allowFinger
      canvasView.drawingPolicy = allowFinger ? .anyInput : .pencilOnly
    }
    let panContacts = allowFinger ? 2 : 1
    scrollView.panGestureRecognizer.minimumNumberOfTouches = panContacts
    if allowFinger { edgePan.maximumNumberOfTouches = 2 }
    edgePan.minimumNumberOfTouches = panContacts
    edgePan.maximumNumberOfTouches = panContacts
    edgePan.isEnabled = self.zoomEnabled
    singleTap.isEnabled = interactive && tapEnabled && !allowFinger
    doubleTap.isEnabled = self.zoomEnabled && !allowFinger
    longPress.isEnabled = interactive && longPressEnabled && !allowFinger
    dismissPan.isEnabled = interactive && dismissEnabled && !allowFinger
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
      if let cachedFull = PencilImageCache.shared.filteredImage(for: imageUrl, nightMode: nightMode) {
        draftPaperView.isHidden = true
        imageView.isHidden = false
        imageView.image = cachedFull
      } else if !placeholderUrl.isEmpty,
        let cachedPh = PencilImageCache.shared.filteredImage(for: placeholderUrl, nightMode: nightMode) {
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
        applyCanonicalDrawing(lastCanonicalDrawing)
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
      canvasView.drawingGestureRecognizer.isEnabled = inkLoaded && !rejectFingerSequence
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
    if gestureRecognizer === edgePan {
      return isInteractive && zoomEnabled && (fingerDrawing || scrollView.zoomScale > 1.01)
    }
    if gestureRecognizer === dismissPan {
      guard isInteractive, scrollView.zoomScale <= 1.01 else { return false }
      let vel = dismissPan.velocity(in: self)
      return abs(vel.y) > abs(vel.x) * 1.2 && vel.y > 0
    }
    return super.gestureRecognizerShouldBegin(gestureRecognizer)
  }

  @objc private func handleSingleTap() {
    onTap(["x": Double(singleTap.location(in: self).x)])
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                         shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
    gestureRecognizer === edgePan && (other === scrollView.panGestureRecognizer ||
      other === scrollView.pinchGestureRecognizer)
  }

  @objc private func handleEdgePan(_ g: UIPanGestureRecognizer) {
    let move = g.translation(in: self)
    let room = max(0, scrollView.contentSize.width - scrollView.bounds.width)
    switch g.state {
    case .began:
      dragZoom = scrollView.zoomScale
      dragOrigin = min(room, max(0, scrollView.contentOffset.x + move.x))
      dragPinched = scrollView.isZooming || (!fingerDrawing && dragZoom <= 1.01)
    case .changed:
      if scrollView.isZooming || abs(scrollView.zoomScale - dragZoom) > 0.035 {
        dragPinched = true
      }
    case .ended:
      guard !dragPinched, !scrollView.isZooming, abs(move.x) > abs(move.y) * 1.2 else { return }
      let projected = dragOrigin - move.x
      let extra = projected - min(room, max(0, projected))
      guard abs(extra) > 60 else { return }
      onEdgePage(["direction": extra > 0 ? 1 : -1, "pageKey": pageKey])
    default: break
    }
  }

  private func contactCountChanged(_ count: Int, pencil: Bool) {
    pencilDown = pencil
    guard fingerDrawing && !pencil else { return }
    if count > 1 && !rejectFingerSequence {
      // Cancel before the scroll view takes over. A partial erasure must roll back too.
      rejectFingerSequence = true
      if toolDown && strokeStart != nil { onSecondFingerCancellation([:]) }
      let before = strokeStart ?? lastCanonicalDrawing
      toolDown = false
      strokeStart = nil
      snapPending = false
      line.reset()
      canvasView.drawingGestureRecognizer.isEnabled = false
      applyCanonicalDrawing(before)
    } else if count == 0 && rejectFingerSequence {
      rejectFingerSequence = false
      canvasView.drawingGestureRecognizer.isEnabled = inkLoaded
    }
  }

  @objc private func observeInk(_ g: UIGestureRecognizer) {
    guard isInteractive, inkLoaded, !rejectFingerSequence else { return }
    switch g.state {
    case .began, .changed:
      line.sample(g.location(in: canvasView), on: canvasView)
    case .ended:
      snapPending = snapPending || line.latched
      line.reset()
    case .cancelled, .failed:
      line.reset()
    default: break
    }
  }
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

  func performUndo() { stepHistory(redo: false) }
  func performRedo() { stepHistory(redo: true) }

  private func stepHistory(redo: Bool) {
    guard isInteractive, inkLoaded, !toolDown else { return }
    finishStroke()
    guard let target = PageInkHistory.shared.step(inkPage, from: lastCanonicalDrawing, redo: redo) else { return }
    applyCanonicalDrawing(target)
    publishDrawing()
    emitHistoryState()
    emitDrawingPresenceIfChanged(!lastCanonicalDrawing.strokes.isEmpty)
  }

  private func emitHistoryState() {
    let state = PageInkHistory.shared.historyState(inkPage)
    onHistoryChanged(["pageKey": pageKey, "canUndo": state.canUndo, "canRedo": state.canRedo])
    PencilCanvasManager.shared.notifyHistoryChanged(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
  }

  func resetZoomScale() {
    guard isInteractive else { return }
    if scrollView.zoomScale > 1.01 {
      scrollView.setZoomScale(1.0, animated: true)
    }
    syncCanvasContentScale(forZoomScale: 1.0)
  }

  func applySyncedDrawing(_ canonicalDrawing: PKDrawing) {
    guard !toolDown else { return }
    saveWorkItem?.cancel()
    saveWorkItem = nil
    applyCanonicalDrawing(canonicalDrawing)
    let state = PageInkHistory.shared.historyState(inkPage)
    onHistoryChanged(["pageKey": pageKey, "canUndo": state.canUndo, "canRedo": state.canRedo])
    emitDrawingPresenceIfChanged(!lastCanonicalDrawing.strokes.isEmpty)
  }

  private func emitDrawingPresenceIfChanged(_ hasStrokes: Bool) {
    guard !pageKey.isEmpty else { return }
    if lastReportedHasStrokes == hasStrokes { return }
    lastReportedHasStrokes = hasStrokes
    onDrawingPresenceChanged(["pageKey": pageKey, "hasStrokes": hasStrokes])
  }

  private func applyCanonicalDrawing(_ canonicalDrawing: PKDrawing) {
    lastCanonicalDrawing = canonicalDrawing
    if isInteractive {
      isLoadingDrawing = true
      displayedDrawing = PencilGeometry.rescale(canonicalDrawing, from: 1, to: drawingScale)
      if canvasView.drawing != displayedDrawing { canvasView.drawing = displayedDrawing }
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

  private func publishDrawing() {
    PencilNoteStore.shared.cacheDrawing(lastCanonicalDrawing, sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    PencilCanvasManager.shared.broadcastDrawing(lastCanonicalDrawing, from: self, sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
    scheduleSave()
  }

  func clearCanvas() {
    saveWorkItem?.cancel()
    saveWorkItem = nil
    line.reset()
    strokeStart = nil
    snapPending = false
    toolDown = false
    inkLoaded = true
    canvasView.drawingGestureRecognizer.isEnabled = !rejectFingerSequence
    canvasView.undoManager?.removeAllActions()
    applyCanonicalDrawing(PKDrawing())
    let state = PageInkHistory.shared.historyState(inkPage)
    onHistoryChanged(["pageKey": pageKey, "canUndo": state.canUndo, "canRedo": state.canRedo])
    emitDrawingPresenceIfChanged(false)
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
      // Keep the already tinted React placeholder visible until the filtered image arrives.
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
        if !isLoadingDrawing && inkLoaded && toolDown { finishStroke() }
        drawingScale = newScale
        if isInteractive { applyCanonicalDrawing(lastCanonicalDrawing) }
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
    let identity = inkPage
    canvasView.undoManager?.removeAllActions()
    snapPending = false
    strokeStart = nil
    line.reset()
    applyCanonicalDrawing(PKDrawing())
    PencilNoteStore.shared.loadDrawing(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey) {
      [weak self] drawing in
      guard let self, self.inkPage == identity else { return }
      self.applyCanonicalDrawing(drawing)
      self.inkLoaded = true
      self.canvasView.drawingGestureRecognizer.isEnabled = !self.rejectFingerSequence
      let state = PageInkHistory.shared.historyState(self.inkPage)
      self.onHistoryChanged(["pageKey": self.pageKey, "canUndo": state.canUndo, "canRedo": state.canRedo])
      self.emitDrawingPresenceIfChanged(!drawing.strokes.isEmpty)
    }
  }

  func canvasViewDidBeginUsingTool(_ canvasView: PKCanvasView) {
    guard !isLoadingDrawing, isInteractive, inkLoaded, !rejectFingerSequence else { return }
    if !toolDown && strokeStart != nil { finishStroke() }
    toolDown = true
    strokeStart = lastCanonicalDrawing
    snapPending = false
    if !fingerDrawing || pencilDown {
      PencilCanvasManager.shared.focus(self, showPicker: true)
      onPencilTouch([:])
    } else {
      PencilCanvasManager.shared.focus(self, showPicker: nextShowToolPicker)
      onPencilTouch(["finger": true])
    }
  }

  func canvasViewDidEndUsingTool(_ canvasView: PKCanvasView) {
    guard !rejectFingerSequence, toolDown else { return }
    toolDown = false
    snapPending = snapPending || line.latched
    line.reset()
    let identity = inkPage
    // PencilKit can publish its final stroke after the end delegate callback.
    DispatchQueue.main.async { [weak self] in
      guard let self, self.inkPage == identity, !self.toolDown, self.strokeStart != nil else { return }
      self.finishStroke()
    }
  }

  func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
    guard !isLoadingDrawing, isInteractive, inkLoaded, !rejectFingerSequence,
          !toolDown, strokeStart != nil, canvasView.drawing != displayedDrawing else { return }
    finishStroke()
  }

  private func finishStroke() {
    guard isInteractive, inkLoaded, !rejectFingerSequence else { return }
    toolDown = false
    let before = strokeStart ?? lastCanonicalDrawing
    let current = canvasView.drawing
    guard current != displayedDrawing else { return }
    let final = snapPending ? PencilLineHold.straightened(current, after: before.strokes.count) : current
    strokeStart = nil
    snapPending = false
    line.reset()
    PageInkHistory.shared.record(before, for: inkPage)
    displayedDrawing = final
    isLoadingDrawing = true
    if final != current { canvasView.drawing = final }
    isLoadingDrawing = false
    lastCanonicalDrawing = PencilGeometry.rescale(final, from: drawingScale, to: 1)
    publishDrawing()
    emitHistoryState()
    emitDrawingPresenceIfChanged(!lastCanonicalDrawing.strokes.isEmpty)
  }

  private func scheduleSave() {
    saveWorkItem?.cancel()
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.saveWorkItem = nil
      PencilNoteStore.shared.saveDrawing(
        self.lastCanonicalDrawing,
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

    Events("onHistoryChanged")

    OnCreate {
      PencilCanvasManager.shared.onHistoryStateChanged = { [weak self] sessionKey, roleId, pageKey, canUndo, canRedo in
        self?.sendEvent("onHistoryChanged", [
          "sessionKey": sessionKey,
          "roleId": roleId,
          "pageKey": pageKey,
          "canUndo": canUndo,
          "canRedo": canRedo,
        ])
      }
    }

    OnDestroy {
      PencilCanvasManager.shared.onHistoryStateChanged = nil
    }

    AsyncFunction("setToolPickerVisible") { (visible: Bool) in
      DispatchQueue.main.async { PencilCanvasManager.shared.setToolPickerVisible(visible) }
    }
    AsyncFunction("undo") { (pageKey: String?) in
      DispatchQueue.main.async { PencilCanvasManager.shared.undo(pageKey: pageKey) }
    }
    AsyncFunction("redo") { (pageKey: String?) in
      DispatchQueue.main.async { PencilCanvasManager.shared.redo(pageKey: pageKey) }
    }
    AsyncFunction("getHistoryState") { (sessionKey: String, roleId: String, pageKey: String?, promise: Promise) in
      DispatchQueue.main.async {
        let state = PencilCanvasManager.shared.historyState(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
        promise.resolve(state)
      }
    }
    AsyncFunction("clearPage") { (sessionKey: String, roleId: String, pageKey: String?) in
      DispatchQueue.main.async {
        PencilCanvasManager.shared.clearPage(sessionKey: sessionKey, roleId: roleId, pageKey: pageKey)
      }
    }
    AsyncFunction("clearSession") { (keepSessionKey: String?) in
      DispatchQueue.main.async {
        PageInkHistory.shared.keep(session: keepSessionKey)
        PencilNoteStore.shared.clearOtherSessions(keeping: keepSessionKey)
      }
    }
    AsyncFunction("renderRolePdfPage") { (sessionKey: String, roleId: String, page: Int, source: String, promise: Promise) in
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          let drawing = try PencilNoteStore.shared.drawingForPdf(sessionKey: sessionKey, roleId: roleId, page: page)
          guard !drawing.strokes.isEmpty else { promise.resolve(source); return }
          guard let data = Data(base64Encoded: source), let image = UIImage(data: data), image.size.width > 0 else {
            promise.reject("PDF_PAGE_INVALID", "原稿图片无法解析")
            return
          }
          let scale = PencilGeometry.scale(forCanvasWidth: image.size.width)
          let bounds = CGRect(origin: .zero, size: image.size)
          let canonical = CGRect(x: 0, y: 0, width: PencilGeometry.canonicalWidth, height: image.size.height / scale)
          let format = UIGraphicsImageRendererFormat()
          format.scale = 1
          format.opaque = true
          let renderer = UIGraphicsImageRenderer(size: image.size, format: format)
          let result = renderer.jpegData(withCompressionQuality: 0.96) { context in
            UIColor.white.setFill()
            context.fill(bounds)
            image.draw(in: bounds)
            drawing.image(from: canonical, scale: scale).draw(in: bounds)
          }
          promise.resolve(result.base64EncodedString())
        } catch { promise.reject("PDF_INK_FAILED", "读取本页批注失败") }
      }
    }
    AsyncFunction("preloadImages") { (urls: [String], deviceHeader: String?, secretHeader: String?) in
      PencilImageCache.shared.preload(urls: urls, deviceHeader: deviceHeader, secretHeader: secretHeader)
    }
    AsyncFunction("preloadDrawings") { (sessionKey: String, roleId: String, pageKeys: [String]) in
      PencilNoteStore.shared.preloadDrawings(sessionKey: sessionKey, roleId: roleId, pageKeys: pageKeys)
    }
    AsyncFunction("listAnnotatedPages") { (sessionKey: String, roleId: String, promise: Promise) in
      PencilNoteStore.shared.annotatedPageKeys(sessionKey: sessionKey, roleId: roleId) { pageKeys in
        promise.resolve(pageKeys)
      }
    }
    AsyncFunction("resetZoom") { (pageKey: String?) in
      DispatchQueue.main.async { PencilCanvasManager.shared.resetZoom(pageKey: pageKey) }
    }

    View(LocalDmPencilKitCanvasView.self) {
      Events("onReady", "onZoomChanged", "onTap", "onEdgePage", "onLongPress", "onPencilTouch", "onSecondFingerCancellation", "onDismissDragUpdate", "onDismissDragEnd", "onHistoryChanged", "onDrawingPresenceChanged")

      Prop("sessionKey") { (view: LocalDmPencilKitCanvasView, v: String) in view.nextSessionKey = v }
      Prop("roleId") { (view: LocalDmPencilKitCanvasView, v: String) in view.nextRoleId = v }
      Prop("allowFingerDrawing") { (view: LocalDmPencilKitCanvasView, v: Bool?) in view.nextFingerDrawing = v ?? false }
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

    // MARK: - Board Spike (Standalone prototype for Boundaries 8, 9, 10)

    AsyncFunction("boardSpikeExportStrokes") { (instanceId: String?, promise: Promise) in
      DispatchQueue.main.async {
        guard let view = BoardSpikeCanvasManager.shared.view(for: instanceId) else {
          promise.resolve([
            "json": "{\"version\":1,\"strokes\":[]}",
            "strokeCount": 0,
            "pointCount": 0,
            "byteLength": 26,
            "serializeMs": 0.0,
          ])
          return
        }
        promise.resolve(view.exportStrokes())
      }
    }

    AsyncFunction("boardSpikeApplyStrokes") { (instanceId: String?, json: String, promise: Promise) in
      DispatchQueue.main.async {
        guard let view = BoardSpikeCanvasManager.shared.view(for: instanceId) else {
          promise.resolve([
            "strokeCount": 0,
            "pointCount": 0,
            "deserializeMs": 0.0,
          ])
          return
        }
        promise.resolve(view.applyStrokes(json: json))
      }
    }

    AsyncFunction("boardSpikeRoundtripRebuild") { (instanceId: String?, promise: Promise) in
      DispatchQueue.main.async {
        guard let view = BoardSpikeCanvasManager.shared.view(for: instanceId) else {
          promise.resolve([
            "json": "{\"version\":1,\"strokes\":[]}",
            "strokeCount": 0,
            "pointCount": 0,
            "byteLength": 26,
            "serializeMs": 0.0,
            "deserializeMs": 0.0,
            "totalMs": 0.0,
          ])
          return
        }
        promise.resolve(view.roundtripRebuildInPlace())
      }
    }

    AsyncFunction("boardSpikeSyncUndoState") { (instanceId: String?, canUndo: Bool, canRedo: Bool) in
      DispatchQueue.main.async {
        BoardSpikeCanvasManager.shared.view(for: instanceId)?.syncUndoState(canUndo: canUndo, canRedo: canRedo)
      }
    }

    AsyncFunction("boardSpikeSetToolPickerVisible") { (instanceId: String?, visible: Bool) in
      DispatchQueue.main.async {
        guard let view = BoardSpikeCanvasManager.shared.view(for: instanceId) else { return }
        BoardSpikeCanvasManager.shared.setToolPickerVisible(visible, for: view)
      }
    }

    AsyncFunction("boardSpikeClearCanvas") { (instanceId: String?) in
      DispatchQueue.main.async {
        BoardSpikeCanvasManager.shared.view(for: instanceId)?.clearCanvasDrawing()
      }
    }

    AsyncFunction("boardSpikeResetZoom") { (instanceId: String?) in
      DispatchQueue.main.async {
        BoardSpikeCanvasManager.shared.view(for: instanceId)?.resetViewport(animated: true)
      }
    }

    View(BoardSpikeCanvasView.self) {
      ViewName("BoardSpikeCanvasView")

      Events(
        "onDrawingCommitted",
        "onElementMoved",
        "onElementSelected",
        "onElementTextChanged",
        "onSystemUndoRedo",
        "onTouchTelemetry"
      )

      Prop("instanceId") { (view: BoardSpikeCanvasView, v: String?) in view.nextInstanceId = v ?? "primary" }
      Prop("allowFingerDrawing") { (view: BoardSpikeCanvasView, v: Bool?) in view.nextAllowFingerDrawing = v ?? false }
      Prop("showToolPicker") { (view: BoardSpikeCanvasView, v: Bool?) in view.nextShowToolPicker = v ?? false }
      Prop("readOnly") { (view: BoardSpikeCanvasView, v: Bool?) in view.nextReadOnly = v ?? false }
      Prop("elementsJson") { (view: BoardSpikeCanvasView, v: String?) in view.nextElementsJson = v ?? "[]" }
      Prop("selectedElementId") { (view: BoardSpikeCanvasView, v: String?) in view.nextSelectedElementId = v ?? "" }

      OnViewDidUpdateProps { (view: BoardSpikeCanvasView) in
        view.commitProps()
      }
    }
  }
}
