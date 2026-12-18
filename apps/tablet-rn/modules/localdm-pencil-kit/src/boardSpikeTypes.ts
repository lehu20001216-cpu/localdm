export type BoardInkType =
  | 'pen'
  | 'pencil'
  | 'marker'
  | 'monoline'
  | 'fountainPen'
  | 'watercolor'
  | 'crayon';

export interface BoardStrokeColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface BoardStrokePoint {
  x: number;
  y: number;
  timeOffset: number;
  width: number;
  height: number;
  opacity: number;
  force: number;
  azimuth: number;
  altitude: number;
  /** Optional iOS 17+ secondaryScale for Pencil Pro / barrel roll fidelity */
  secondaryScale?: number;
}

export type BoardStrokeMaskOp = 'M' | 'L' | 'Q' | 'C' | 'Z';

export interface BoardStrokeMaskElement {
  op: BoardStrokeMaskOp;
  points: number[];
}

export interface BoardStroke {
  inkType: BoardInkType;
  color: BoardStrokeColor;
  /** 6-element CGAffineTransform [a, b, c, d, tx, ty] */
  transform: [number, number, number, number, number, number];
  creationTime: number;
  /** Optional iOS 16+ PencilKit randomSeed for textured ink fidelity */
  randomSeed?: number;
  /** Optional UIBezierPath mask elements preserved across pixel-eraser cuts */
  mask?: BoardStrokeMaskElement[];
  points: BoardStrokePoint[];
}

export interface BoardStrokeDocument {
  version: 1;
  strokes: BoardStroke[];
}

export type BoardElementKind = 'sticker' | 'text';

export interface BoardElement {
  id: string;
  kind: BoardElementKind;
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  text: string;
  sourceLabel: string;
}

export interface BoardReadyEvent {
  instanceId: string;
}

export interface BoardDrawingCommittedEvent {
  beforeJson: string;
  afterJson: string;
  actionKind: 'add' | 'erase' | 'modify';
  strokeCount: number;
  pointCount: number;
  byteLength: number;
  serializeMs: number;
}

export interface BoardElementMovedEvent {
  id: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

export interface BoardElementSelectedEvent {
  id: string;
}

export interface BoardElementTextChangedEvent {
  id: string;
  text: string;
}

export interface BoardSystemUndoRedoEvent {
  direction: 'undo' | 'redo';
  source: string;
}

export interface BoardTouchTelemetryEvent {
  event: string;
  elementId?: string;
  whileDraggingElement?: boolean;
}

export interface BoardStrokeExportResult {
  json: string;
  strokeCount: number;
  pointCount: number;
  byteLength: number;
  serializeMs: number;
}

export interface BoardStrokeApplyResult {
  applied?: boolean;
  strokeCount: number;
  pointCount: number;
  deserializeMs: number;
}

export interface BoardRoundtripMetrics {
  json: string;
  strokeCount: number;
  pointCount: number;
  byteLength: number;
  serializeMs: number;
  deserializeMs: number;
  totalMs: number;
}

export interface BoardSpikeNativeViewProps {
  instanceId: string;
  allowFingerDrawing?: boolean;
  showToolPicker?: boolean;
  readOnly?: boolean;
  elementsJson: string;
  selectedElementId?: string;
  style?: unknown;
  onReady?: (event: BoardReadyEvent) => void;
  onDrawingCommitted?: (event: BoardDrawingCommittedEvent) => void;
  onElementMoved?: (event: BoardElementMovedEvent) => void;
  onElementSelected?: (event: BoardElementSelectedEvent) => void;
  onElementTextChanged?: (event: BoardElementTextChangedEvent) => void;
  onSystemUndoRedo?: (event: BoardSystemUndoRedoEvent) => void;
  onTouchTelemetry?: (event: BoardTouchTelemetryEvent) => void;
}
