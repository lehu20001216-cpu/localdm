// Adapted from T3 Code (https://github.com/pingdotgg/t3code)
// Original file: apps/mobile/modules/t3-native-controls/ios/T3NativeImageViewer.swift
// License: MIT

import CoreImage
import ExpoModulesCore
import ImageIO
import UIKit

struct ViewerGalleryItem: Record {
  @Field var uri: String = ""
  @Field var headers: [String: String]?
  @Field var aspectRatio: Double?
  @Field var cacheKey: String?
}

public class LocalDmImageViewerModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LocalDmImageViewer")

    AsyncFunction("openGallery") { (items: [ViewerGalleryItem], initialIndex: Int, nightMode: String, promise: Promise) in
      DispatchQueue.main.async {
        guard !items.isEmpty, let presenter = Self.topViewController() else {
          promise.resolve(initialIndex)
          return
        }
        let clamped = max(0, min(items.count - 1, initialIndex))
        let controller = LocalDmGalleryController(
          items: items,
          initialIndex: clamped,
          nightMode: nightMode
        ) { finalIndex in
          promise.resolve(finalIndex)
        }
        controller.modalPresentationStyle = .overFullScreen
        controller.modalTransitionStyle = .crossDissolve
        presenter.present(controller, animated: true)
      }
    }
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

/// Serializes image decoding so only one full-resolution page decodes at a time,
/// and releases pages outside the +/-1 neighbour window (per T3NativeImageViewer).
private final class LocalDmGalleryController: UIPageViewController, UIPageViewControllerDataSource, UIPageViewControllerDelegate {
  private static let maxCachedPixels = 48 * 1024 * 1024
  nonisolated(unsafe) private static let ciContext = CIContext(options: nil)
  private static let decodedImageCache: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.totalCostLimit = maxCachedPixels
    cache.countLimit = 48
    return cache
  }()

  private static func cacheIdentifier(item: ViewerGalleryItem, nightMode: String) -> NSString {
    let baseKey = (item.cacheKey?.isEmpty == false) ? item.cacheKey! : item.uri
    return "\(nightMode)|\(baseKey)" as NSString
  }

  private static func pixelCost(of image: UIImage) -> Int {
    if let cg = image.cgImage {
      return max(1, cg.width * cg.height)
    }
    let w = max(1, Int((image.size.width * image.scale).rounded()))
    let h = max(1, Int((image.size.height * image.scale).rounded()))
    return max(1, w * h)
  }

  private let items: [ViewerGalleryItem]
  private let nightMode: String
  private let onFinish: (Int) -> Void
  private var currentIndex: Int
  private var decodedImages: [Int: UIImage] = [:]
  private var decodeTasks: [Int: Task<Void, Never>] = [:]
  private var decodeTaskTokens: [Int: UUID] = [:]
  private var decodeQueue: Task<Void, Never>?
  private let closeButton = UIButton(type: .system)
  private var finished = false

  init(items: [ViewerGalleryItem], initialIndex: Int, nightMode: String, onFinish: @escaping (Int) -> Void) {
    self.items = items
    self.currentIndex = initialIndex
    self.nightMode = nightMode
    self.onFinish = onFinish
    super.init(transitionStyle: .scroll, navigationOrientation: .horizontal, options: [.interPageSpacing: 20])
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor.black.withAlphaComponent(0.95)
    dataSource = self
    delegate = self

    let firstVC = makePageController(index: currentIndex)
    setViewControllers([firstVC], direction: .forward, animated: false)
    updateDecodeWindow()

    closeButton.setImage(UIImage(systemName: "xmark.circle.fill"), for: .normal)
    closeButton.tintColor = .white
    closeButton.translatesAutoresizingMaskIntoConstraints = false
    closeButton.addTarget(self, action: #selector(handleClose), for: .touchUpInside)
    view.addSubview(closeButton)
    NSLayoutConstraint.activate([
      closeButton.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
      closeButton.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
      closeButton.widthAnchor.constraint(equalToConstant: 40),
      closeButton.heightAnchor.constraint(equalToConstant: 40),
    ])
  }

  @objc private func handleClose() {
    guard !finished else { return }
    finished = true
    for (_, task) in decodeTasks { task.cancel() }
    decodeTasks.removeAll()
    decodeTaskTokens.removeAll()
    decodedImages.removeAll()
    let finalIdx = currentIndex
    dismiss(animated: true) { [onFinish] in
      onFinish(finalIdx)
    }
  }

  private func makePageController(index: Int) -> GalleryZoomPageController {
    let cached: UIImage?
    if let local = decodedImages[index] {
      cached = local
    } else if items.indices.contains(index) {
      let key = Self.cacheIdentifier(item: items[index], nightMode: nightMode)
      cached = Self.decodedImageCache.object(forKey: key)
      if let hit = cached {
        decodedImages[index] = hit
      }
    } else {
      cached = nil
    }
    let vc = GalleryZoomPageController(
      index: index,
      initialImage: cached,
      onDismiss: { [weak self] in self?.handleClose() }
    )
    return vc
  }

  private func updateDecodeWindow() {
    for idx in Array(decodedImages.keys) where abs(idx - currentIndex) > 1 {
      decodedImages.removeValue(forKey: idx)
    }
    for (idx, task) in decodeTasks where abs(idx - currentIndex) > 1 {
      task.cancel()
      decodeTasks.removeValue(forKey: idx)
      decodeTaskTokens.removeValue(forKey: idx)
    }
    for idx in max(0, currentIndex - 1)...min(items.count - 1, currentIndex + 1) {
      enqueueDecode(index: idx)
    }
  }

  private func enqueueDecode(index: Int) {
    guard decodedImages[index] == nil, decodeTasks[index] == nil, items.indices.contains(index) else { return }
    let item = items[index]
    let uri = item.uri
    let headers = item.headers
    let mode = nightMode
    let key = Self.cacheIdentifier(item: item, nightMode: mode)
    if let cached = Self.decodedImageCache.object(forKey: key) {
      decodedImages[index] = cached
      if let visible = viewControllers?.first as? GalleryZoomPageController, visible.index == index {
        visible.setImage(cached)
      }
      return
    }
    let token = UUID()
    let previous = decodeQueue
    let task = Task { @MainActor [weak self] in
      defer {
        if let self, self.decodeTaskTokens[index] == token {
          self.decodeTaskTokens[index] = nil
          self.decodeTasks[index] = nil
        }
      }
      await previous?.value
      guard let self, !Task.isCancelled, !self.finished else { return }
      let img = await Task.detached(priority: .userInitiated) {
        await Self.fetchAndDecode(uri: uri, headers: headers, nightMode: mode)
      }.value
      guard let img, !Task.isCancelled, !self.finished else { return }
      Self.decodedImageCache.setObject(img, forKey: key, cost: Self.pixelCost(of: img))
      self.decodedImages[index] = img
      if let visible = self.viewControllers?.first as? GalleryZoomPageController, visible.index == index {
        visible.setImage(img)
      }
    }
    decodeQueue = task
    decodeTasks[index] = task
    decodeTaskTokens[index] = token
  }

  nonisolated private static func fetchAndDecode(uri: String, headers: [String: String]?, nightMode: String) async -> UIImage? {
    guard let url = URL(string: uri) else { return nil }
    let data: Data?
    if url.isFileURL {
      data = try? Data(contentsOf: url)
    } else {
      var req = URLRequest(url: url, cachePolicy: .returnCacheDataElseLoad, timeoutInterval: 20)
      headers?.forEach { k, v in req.setValue(v, forHTTPHeaderField: k) }
      data = try? await URLSession.shared.data(for: req).0
    }
    guard let rawData = data, let rawImage = UIImage(data: rawData) else { return nil }
    return applyNightFilter(mode: nightMode, image: rawImage)
  }

  nonisolated private static func applyNightFilter(mode: String, image: UIImage) -> UIImage {
    guard mode == "dim" || mode == "invert", let ci = CIImage(image: image),
          let filter = CIFilter(name: "CIColorMatrix") else { return image }
    filter.setValue(ci, forKey: kCIInputImageKey)
    if mode == "dim" {
      filter.setValue(CIVector(x: 0.66, y: 0, z: 0, w: 0), forKey: "inputRVector")
      filter.setValue(CIVector(x: 0, y: 0.60, z: 0, w: 0), forKey: "inputGVector")
      filter.setValue(CIVector(x: 0, y: 0, z: 0.50, w: 0), forKey: "inputBVector")
    } else {
      filter.setValue(CIVector(x: -0.86, y: 0, z: 0, w: 0), forKey: "inputRVector")
      filter.setValue(CIVector(x: 0, y: -0.82, z: 0, w: 0), forKey: "inputGVector")
      filter.setValue(CIVector(x: 0, y: 0, z: -0.74, w: 0), forKey: "inputBVector")
      filter.setValue(CIVector(x: 242.0 / 255.0, y: 224.0 / 255.0, z: 194.0 / 255.0, w: 0), forKey: "inputBiasVector")
    }
    guard let out = filter.outputImage, let cg = Self.ciContext.createCGImage(out, from: out.extent) else { return image }
    return UIImage(cgImage: cg, scale: image.scale, orientation: image.imageOrientation)
  }

  func pageViewController(_ pvc: UIPageViewController, viewControllerBefore vc: UIViewController) -> UIViewController? {
    guard let pageVC = vc as? GalleryZoomPageController, pageVC.index > 0 else { return nil }
    return makePageController(index: pageVC.index - 1)
  }

  func pageViewController(_ pvc: UIPageViewController, viewControllerAfter vc: UIViewController) -> UIViewController? {
    guard let pageVC = vc as? GalleryZoomPageController, pageVC.index + 1 < items.count else { return nil }
    return makePageController(index: pageVC.index + 1)
  }

  func pageViewController(_ pvc: UIPageViewController, didFinishAnimating finished: Bool, previousViewControllers: [UIViewController], transitionCompleted completed: Bool) {
    if completed, let pageVC = pvc.viewControllers?.first as? GalleryZoomPageController {
      currentIndex = pageVC.index
      updateDecodeWindow()
    }
  }
}

private final class GalleryZoomPageController: UIViewController, UIScrollViewDelegate {
  let index: Int
  private let onDismiss: () -> Void
  private let scrollView = UIScrollView()
  private let imageView = UIImageView()

  init(index: Int, initialImage: UIImage?, onDismiss: @escaping () -> Void) {
    self.index = index
    self.onDismiss = onDismiss
    super.init(nibName: nil, bundle: nil)
    imageView.image = initialImage
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    scrollView.frame = view.bounds
    scrollView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    scrollView.delegate = self
    scrollView.minimumZoomScale = 1.0
    scrollView.maximumZoomScale = 4.0
    scrollView.showsVerticalScrollIndicator = false
    scrollView.showsHorizontalScrollIndicator = false
    view.addSubview(scrollView)

    imageView.frame = scrollView.bounds
    imageView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    imageView.contentMode = .scaleAspectFit
    scrollView.addSubview(imageView)

    let singleTap = UITapGestureRecognizer(target: self, action: #selector(handleSingleTap))
    let doubleTap = UITapGestureRecognizer(target: self, action: #selector(handleDoubleTap(_:)))
    doubleTap.numberOfTapsRequired = 2
    singleTap.require(toFail: doubleTap)
    view.addGestureRecognizer(singleTap)
    view.addGestureRecognizer(doubleTap)
  }

  func setImage(_ image: UIImage) {
    imageView.image = image
  }

  func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }

  @objc private func handleSingleTap() {
    if scrollView.zoomScale > 1.02 {
      scrollView.setZoomScale(1.0, animated: true)
    } else {
      onDismiss()
    }
  }

  @objc private func handleDoubleTap(_ g: UITapGestureRecognizer) {
    if scrollView.zoomScale > 1.02 {
      scrollView.setZoomScale(1.0, animated: true)
    } else {
      let pt = g.location(in: imageView)
      let w = scrollView.bounds.width / 2.5
      let h = scrollView.bounds.height / 2.5
      scrollView.zoom(to: CGRect(x: pt.x - w / 2, y: pt.y - h / 2, width: w, height: h), animated: true)
    }
  }
}
