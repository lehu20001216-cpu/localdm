import ExpoModulesCore
import Foundation

/// Standalone Expo module for the Board Spike prototype (Boundaries 8, 9, 10).
/// Kept strictly separate from `LocalDmPencilKitModule` so the existing reader
/// PencilKit module remains completely untouched.
public class BoardSpikeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BoardSpikeCanvasView")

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
            "applied": false,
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
      Events(
        "onReady",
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
