import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';
import React from 'react';
import { Platform, type StyleProp, type ViewStyle } from 'react-native';
import type {
  BoardDrawingCommittedEvent,
  BoardElementMovedEvent,
  BoardElementSelectedEvent,
  BoardElementTextChangedEvent,
  BoardReadyEvent,
  BoardRoundtripMetrics,
  BoardSpikeNativeViewProps,
  BoardStrokeApplyResult,
  BoardStrokeExportResult,
  BoardSystemUndoRedoEvent,
  BoardTouchTelemetryEvent,
} from './boardSpikeTypes';

interface BoardSpikeNativeModule {
  boardSpikeExportStrokes?(instanceId?: string | null): Promise<BoardStrokeExportResult>;
  boardSpikeApplyStrokes?(instanceId: string | null, json: string): Promise<BoardStrokeApplyResult>;
  boardSpikeRoundtripRebuild?(instanceId?: string | null): Promise<BoardRoundtripMetrics>;
  boardSpikeSyncUndoState?(instanceId: string | null, canUndo: boolean, canRedo: boolean): Promise<void>;
  boardSpikeSetToolPickerVisible?(instanceId: string | null, visible: boolean): Promise<void>;
  boardSpikeClearCanvas?(instanceId?: string | null): Promise<void>;
  boardSpikeResetZoom?(instanceId?: string | null): Promise<void>;
}

interface NativeEventWrapper<T> {
  nativeEvent: T;
}

type RawBoardSpikeViewProps = {
  instanceId: string;
  allowFingerDrawing?: boolean;
  showToolPicker?: boolean;
  readOnly?: boolean;
  elementsJson: string;
  selectedElementId?: string;
  style?: StyleProp<ViewStyle>;
  onReady?: (e: NativeEventWrapper<BoardReadyEvent>) => void;
  onDrawingCommitted?: (e: NativeEventWrapper<BoardDrawingCommittedEvent>) => void;
  onElementMoved?: (e: NativeEventWrapper<BoardElementMovedEvent>) => void;
  onElementSelected?: (e: NativeEventWrapper<BoardElementSelectedEvent>) => void;
  onElementTextChanged?: (e: NativeEventWrapper<BoardElementTextChangedEvent>) => void;
  onSystemUndoRedo?: (e: NativeEventWrapper<BoardSystemUndoRedoEvent>) => void;
  onTouchTelemetry?: (e: NativeEventWrapper<BoardTouchTelemetryEvent>) => void;
};

let cachedNativeModule: BoardSpikeNativeModule | null | undefined;
let NativeBoardSpikeView: React.ComponentType<RawBoardSpikeViewProps> | null = null;

function getBoardSpikeModule(): BoardSpikeNativeModule | null {
  if (Platform.OS !== 'ios') return null;
  if (cachedNativeModule !== undefined) return cachedNativeModule;
  try {
    cachedNativeModule = requireOptionalNativeModule<BoardSpikeNativeModule>('BoardSpikeCanvasView');
  } catch {
    cachedNativeModule = null;
  }
  return cachedNativeModule;
}

export function isBoardSpikeNativeAvailable(): boolean {
  const mod = getBoardSpikeModule();
  return Boolean(mod && typeof mod.boardSpikeExportStrokes === 'function');
}

function getNativeView(): React.ComponentType<RawBoardSpikeViewProps> | null {
  if (Platform.OS !== 'ios' || !isBoardSpikeNativeAvailable()) return null;
  if (NativeBoardSpikeView) return NativeBoardSpikeView;
  try {
    NativeBoardSpikeView = requireNativeViewManager<RawBoardSpikeViewProps>('BoardSpikeCanvasView');
  } catch {
    NativeBoardSpikeView = null;
  }
  return NativeBoardSpikeView;
}

export const BoardSpikeBridge = {
  async exportStrokes(instanceId = 'primary'): Promise<BoardStrokeExportResult | null> {
    const mod = getBoardSpikeModule();
    if (!mod?.boardSpikeExportStrokes) return null;
    try {
      return await mod.boardSpikeExportStrokes(instanceId);
    } catch {
      return null;
    }
  },
  async applyStrokes(instanceId: string, json: string): Promise<BoardStrokeApplyResult | null> {
    const mod = getBoardSpikeModule();
    if (!mod?.boardSpikeApplyStrokes) return null;
    try {
      return await mod.boardSpikeApplyStrokes(instanceId, json);
    } catch {
      return null;
    }
  },
  async roundtripRebuild(instanceId = 'primary'): Promise<BoardRoundtripMetrics | null> {
    const mod = getBoardSpikeModule();
    if (!mod?.boardSpikeRoundtripRebuild) return null;
    try {
      return await mod.boardSpikeRoundtripRebuild(instanceId);
    } catch {
      return null;
    }
  },
  async syncUndoState(instanceId: string, canUndo: boolean, canRedo: boolean): Promise<void> {
    const mod = getBoardSpikeModule();
    if (!mod?.boardSpikeSyncUndoState) return;
    try {
      await mod.boardSpikeSyncUndoState(instanceId, canUndo, canRedo);
    } catch {
      // ignore in unsupported runtimes
    }
  },
  async setToolPickerVisible(instanceId: string, visible: boolean): Promise<void> {
    const mod = getBoardSpikeModule();
    if (!mod?.boardSpikeSetToolPickerVisible) return;
    try {
      await mod.boardSpikeSetToolPickerVisible(instanceId, visible);
    } catch {
      // ignore
    }
  },
  async clearCanvas(instanceId = 'primary'): Promise<void> {
    const mod = getBoardSpikeModule();
    if (!mod?.boardSpikeClearCanvas) return;
    try {
      await mod.boardSpikeClearCanvas(instanceId);
    } catch {
      // ignore
    }
  },
  async resetZoom(instanceId = 'primary'): Promise<void> {
    const mod = getBoardSpikeModule();
    if (!mod?.boardSpikeResetZoom) return;
    try {
      await mod.boardSpikeResetZoom(instanceId);
    } catch {
      // ignore
    }
  },
};

export function BoardSpikeNativeView({
  instanceId,
  allowFingerDrawing = false,
  showToolPicker = false,
  readOnly = false,
  elementsJson,
  selectedElementId = '',
  style,
  onReady,
  onDrawingCommitted,
  onElementMoved,
  onElementSelected,
  onElementTextChanged,
  onSystemUndoRedo,
  onTouchTelemetry,
}: BoardSpikeNativeViewProps): React.ReactElement | null {
  const NativeView = getNativeView();
  if (!NativeView) return null;
  return React.createElement(NativeView, {
    instanceId,
    allowFingerDrawing,
    showToolPicker,
    readOnly,
    elementsJson,
    selectedElementId,
    style: style as StyleProp<ViewStyle>,
    onReady: onReady ? (e) => onReady(e.nativeEvent) : undefined,
    onDrawingCommitted: onDrawingCommitted ? (e) => onDrawingCommitted(e.nativeEvent) : undefined,
    onElementMoved: onElementMoved ? (e) => onElementMoved(e.nativeEvent) : undefined,
    onElementSelected: onElementSelected ? (e) => onElementSelected(e.nativeEvent) : undefined,
    onElementTextChanged: onElementTextChanged ? (e) => onElementTextChanged(e.nativeEvent) : undefined,
    onSystemUndoRedo: onSystemUndoRedo ? (e) => onSystemUndoRedo(e.nativeEvent) : undefined,
    onTouchTelemetry: onTouchTelemetry ? (e) => onTouchTelemetry(e.nativeEvent) : undefined,
  });
}
