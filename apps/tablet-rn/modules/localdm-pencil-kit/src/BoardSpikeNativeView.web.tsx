import type React from 'react';
import type {
  BoardRoundtripMetrics,
  BoardSpikeNativeViewProps,
  BoardStrokeApplyResult,
  BoardStrokeExportResult,
} from './boardSpikeTypes';

export function isBoardSpikeNativeAvailable(): boolean {
  return false;
}

export const BoardSpikeBridge = {
  async exportStrokes(_instanceId = 'primary'): Promise<BoardStrokeExportResult | null> {
    return null;
  },
  async applyStrokes(_instanceId: string, _json: string): Promise<BoardStrokeApplyResult | null> {
    return null;
  },
  async roundtripRebuild(_instanceId = 'primary'): Promise<BoardRoundtripMetrics | null> {
    return null;
  },
  async syncUndoState(_instanceId: string, _canUndo: boolean, _canRedo: boolean): Promise<void> {},
  async setToolPickerVisible(_instanceId: string, _visible: boolean): Promise<void> {},
  async clearCanvas(_instanceId = 'primary'): Promise<void> {},
  async resetZoom(_instanceId = 'primary'): Promise<void> {},
};

export function BoardSpikeNativeView(_props: BoardSpikeNativeViewProps): React.ReactElement | null {
  return null;
}
