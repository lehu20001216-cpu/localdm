import type { BoardElement } from '../../../../modules/localdm-pencil-kit/src';
import {
  canRedoCommand,
  canUndoCommand,
  clearBoardCommandStack,
  createBoardCommandStack,
  pushBoardCommand,
  redoBoardCommand,
  undoBoardCommand,
  type BoardSnapshot,
} from '../boardCommandStack';
import { EMPTY_STROKE_DOCUMENT_JSON } from '../boardStrokeCodec';

const STROKE_1 = '{"version":1,"strokes":[{"inkType":"pen","color":{"r":1,"g":1,"b":1,"a":1},"transform":[1,0,0,1,0,0],"creationTime":1,"points":[{"x":10,"y":20,"timeOffset":0,"width":4,"height":4,"opacity":1,"force":0.5,"azimuth":0,"altitude":1.2}]}]}';
const STROKE_2 = '{"version":1,"strokes":[{"inkType":"pen","color":{"r":1,"g":1,"b":1,"a":1},"transform":[1,0,0,1,0,0],"creationTime":1,"points":[{"x":10,"y":20,"timeOffset":0,"width":4,"height":4,"opacity":1,"force":0.5,"azimuth":0,"altitude":1.2}]},{"inkType":"marker","color":{"r":1,"g":0.8,"b":0.4,"a":0.5},"transform":[1,0,0,1,0,0],"creationTime":2,"points":[{"x":40,"y":50,"timeOffset":0,"width":14,"height":14,"opacity":0.5,"force":0.5,"azimuth":0,"altitude":1.0}]}]}';

function makeElement(id: string, x: number, y: number, text = '初始文案'): BoardElement {
  return {
    id,
    kind: 'sticker',
    x,
    y,
    width: 220,
    height: 150,
    title: `贴图 ${id}`,
    text,
    sourceLabel: '线索卡',
  };
}

describe('boardCommandStack (Boundary 9 unified command stack)', () => {
  test('undoes and redoes interleaved stroke add/erase, element move, element delete, and clear in exact chronological order', () => {
    const initialEl = makeElement('el-1', 100, 120);
    let snapshot: BoardSnapshot = {
      strokesJson: EMPTY_STROKE_DOCUMENT_JSON,
      elements: [initialEl],
    };
    let stack = createBoardCommandStack(50);

    // 1. Add stroke 1
    stack = pushBoardCommand(stack, {
      type: 'strokes',
      actionKind: 'add',
      beforeStrokesJson: snapshot.strokesJson,
      afterStrokesJson: STROKE_1,
      label: '新增一笔',
    });
    snapshot = { ...snapshot, strokesJson: STROKE_1 };

    // 2. Move element el-1
    stack = pushBoardCommand(stack, {
      type: 'moveElement',
      elementId: 'el-1',
      elementTitle: initialEl.title,
      fromX: 100,
      fromY: 120,
      toX: 340,
      toY: 260,
      label: '拖动贴图',
    });
    snapshot = {
      ...snapshot,
      elements: [{ ...initialEl, x: 340, y: 260 }],
    };

    // 3. Add stroke 2
    stack = pushBoardCommand(stack, {
      type: 'strokes',
      actionKind: 'add',
      beforeStrokesJson: STROKE_1,
      afterStrokesJson: STROKE_2,
      label: '新增第二笔',
    });
    snapshot = { ...snapshot, strokesJson: STROKE_2 };

    // 4. Delete element el-1
    const movedEl = snapshot.elements[0]!;
    stack = pushBoardCommand(stack, {
      type: 'deleteElement',
      element: movedEl,
      index: 0,
      label: '删除贴图',
    });
    snapshot = { ...snapshot, elements: [] };

    // 5. Clear all
    stack = pushBoardCommand(stack, {
      type: 'clearAll',
      beforeStrokesJson: snapshot.strokesJson,
      beforeElements: snapshot.elements,
      label: '清空黑板',
    });
    snapshot = { strokesJson: EMPTY_STROKE_DOCUMENT_JSON, elements: [] };

    expect(canUndoCommand(stack)).toBe(true);
    expect(canRedoCommand(stack)).toBe(false);

    // Undo 5 (clearAll) -> restores STROKE_2, still 0 elements
    let step = undoBoardCommand(stack, snapshot);
    stack = step.stack;
    snapshot = step.snapshot;
    expect(step.appliedCommand?.type).toBe('clearAll');
    expect(step.strokesChanged).toBe(true);
    expect(step.elementsChanged).toBe(true);
    expect(snapshot.strokesJson).toBe(STROKE_2);
    expect(snapshot.elements).toHaveLength(0);

    // Undo 4 (deleteElement) -> restores moved el-1 at (340, 260)
    step = undoBoardCommand(stack, snapshot);
    stack = step.stack;
    snapshot = step.snapshot;
    expect(step.appliedCommand?.type).toBe('deleteElement');
    expect(step.strokesChanged).toBe(false);
    expect(step.elementsChanged).toBe(true);
    expect(snapshot.elements).toHaveLength(1);
    expect(snapshot.elements[0]?.x).toBe(340);
    expect(snapshot.elements[0]?.y).toBe(260);

    // Undo 3 (stroke 2) -> back to STROKE_1
    step = undoBoardCommand(stack, snapshot);
    stack = step.stack;
    snapshot = step.snapshot;
    expect(step.appliedCommand?.type).toBe('strokes');
    expect(step.strokesChanged).toBe(true);
    expect(step.elementsChanged).toBe(false);
    expect(snapshot.strokesJson).toBe(STROKE_1);

    // Undo 2 (moveElement) -> el-1 back to (100, 120)
    step = undoBoardCommand(stack, snapshot);
    stack = step.stack;
    snapshot = step.snapshot;
    expect(step.appliedCommand?.type).toBe('moveElement');
    expect(snapshot.elements[0]?.x).toBe(100);
    expect(snapshot.elements[0]?.y).toBe(120);

    // Undo 1 (stroke 1) -> back to empty strokes
    step = undoBoardCommand(stack, snapshot);
    stack = step.stack;
    snapshot = step.snapshot;
    expect(step.appliedCommand?.type).toBe('strokes');
    expect(snapshot.strokesJson).toBe(EMPTY_STROKE_DOCUMENT_JSON);
    expect(canUndoCommand(stack)).toBe(false);
    expect(canRedoCommand(stack)).toBe(true);

    // Redo all 5 steps back to cleared state
    for (let i = 0; i < 5; i += 1) {
      step = redoBoardCommand(stack, snapshot);
      stack = step.stack;
      snapshot = step.snapshot;
      expect(step.appliedCommand).not.toBeNull();
    }
    expect(snapshot.strokesJson).toBe(EMPTY_STROKE_DOCUMENT_JSON);
    expect(snapshot.elements).toHaveLength(0);
    expect(canRedoCommand(stack)).toBe(false);
  });

  test('pushing a new command after undo truncates the redo stack and enforces maxDepth', () => {
    let stack = createBoardCommandStack(2);
    let snapshot: BoardSnapshot = {
      strokesJson: EMPTY_STROKE_DOCUMENT_JSON,
      elements: [],
    };

    const el1 = makeElement('a', 10, 10);
    const el2 = makeElement('b', 20, 20);
    const el3 = makeElement('c', 30, 30);

    stack = pushBoardCommand(stack, { type: 'addElement', element: el1, label: '加 a' });
    snapshot = { ...snapshot, elements: [el1] };
    stack = pushBoardCommand(stack, { type: 'addElement', element: el2, label: '加 b' });
    snapshot = { ...snapshot, elements: [el1, el2] };
    stack = pushBoardCommand(stack, { type: 'addElement', element: el3, label: '加 c' });
    snapshot = { ...snapshot, elements: [el1, el2, el3] };

    // maxDepth=2 keeps only the last 2 commands
    expect(stack.past).toHaveLength(2);

    const undone = undoBoardCommand(stack, snapshot);
    stack = undone.stack;
    snapshot = undone.snapshot;
    expect(snapshot.elements.map((e) => e.id)).toEqual(['a', 'b']);
    expect(canRedoCommand(stack)).toBe(true);

    // New command truncates future
    stack = pushBoardCommand(stack, {
      type: 'updateElementText',
      elementId: 'b',
      beforeText: '初始文案',
      afterText: '修改后',
      label: '改字',
    });
    expect(canRedoCommand(stack)).toBe(false);

    const cleared = clearBoardCommandStack(stack);
    expect(canUndoCommand(cleared)).toBe(false);
    expect(canRedoCommand(cleared)).toBe(false);
  });

  test('undo and redo on empty stacks are safe no-ops', () => {
    const stack = createBoardCommandStack();
    const snapshot: BoardSnapshot = {
      strokesJson: EMPTY_STROKE_DOCUMENT_JSON,
      elements: [makeElement('x', 5, 5)],
    };
    const u = undoBoardCommand(stack, snapshot);
    expect(u.appliedCommand).toBeNull();
    expect(u.strokesChanged).toBe(false);
    expect(u.elementsChanged).toBe(false);

    const r = redoBoardCommand(stack, snapshot);
    expect(r.appliedCommand).toBeNull();
    expect(r.strokesChanged).toBe(false);
    expect(r.elementsChanged).toBe(false);
  });
});
