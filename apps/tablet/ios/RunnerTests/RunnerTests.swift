import PencilKit
import XCTest

@testable import Runner

class RunnerTests: XCTestCase {

  private func drawing() -> PKDrawing {
    func point(_ x: CGFloat, _ y: CGFloat, _ t: TimeInterval) -> PKStrokePoint {
      PKStrokePoint(location: CGPoint(x: x, y: y), timeOffset: t, size: CGSize(width: 4, height: 4),
                    opacity: 1, force: 1, azimuth: 0, altitude: .pi / 2)
    }
    let path = PKStrokePath(controlPoints: [point(100, 200, 0), point(300, 400, 0.1)], creationDate: Date())
    return PKDrawing(strokes: [PKStroke(ink: PKInk(.pen, color: .black), path: path)])
  }

  func testScaleFollowsCanvasWidth() {
    XCTAssertEqual(PencilGeometry.scale(forCanvasWidth: 500), 0.5, accuracy: 0.0001)
    XCTAssertEqual(PencilGeometry.scale(forCanvasWidth: PencilGeometry.canonicalWidth), 1, accuracy: 0.0001)
  }

  /// 拉草稿面板把页面从 800 宽压到 500 宽：笔迹跟着缩，相对原稿的位置不变。
  func testRescaleKeepsPositionRelativeToPage() {
    let stored = drawing()
    let at800 = PencilGeometry.rescale(stored, from: 1, to: PencilGeometry.scale(forCanvasWidth: 800))
    let at500 = PencilGeometry.rescale(at800, from: 0.8, to: 0.5)
    XCTAssertEqual(at500.bounds.midX / 500, stored.bounds.midX / 1000, accuracy: 0.002)
    XCTAssertEqual(at500.bounds.midY / 500, stored.bounds.midY / 1000, accuracy: 0.002)

    let back = PencilGeometry.rescale(at500, from: 0.5, to: 1)
    XCTAssertEqual(back.bounds.minX, stored.bounds.minX, accuracy: 0.5)
    XCTAssertEqual(back.bounds.maxY, stored.bounds.maxY, accuracy: 0.5)
  }

  func testSameScaleIsNoop() {
    let d = drawing()
    XCTAssertEqual(PencilGeometry.rescale(d, from: 0.7, to: 0.7).bounds, d.bounds)
  }
}
