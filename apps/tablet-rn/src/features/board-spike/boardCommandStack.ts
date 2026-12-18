import type { BoardElement } from '../../../modules/localdm-pencil-kit/src';
import { EMPTY_STROKE_DOCUMENT_JSON } from './boardStrokeCodec';

export type BoardCommand =
  | {
      type: 'strokes';
      actionKind: 'add' | 'erase' | 'modify';
      beforeStrokesJson: string;
      afterStrokesJson: string;
      label: string;
    }
  | {
      type: 'moveElement';
      elementId: string;
      elementTitle: string;
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
      label: string;
    }
  | {
      type: 'addElement';
      element: BoardElement;
      label: string;
    }
  | {
      type: 'deleteElement';
      element: BoardElement;
      index: number;
      label: string;
    }
  | {
      type: 'updateElementText';
      elementId: string;
      beforeText: string;
      afterText: string;
      label: string;
    }
  | {
      type: 'clearAll';
      beforeStrokesJson: string;
      beforeElements: readonly BoardElement[];
      label: string;
    };

export interface BoardSnapshot {
  strokesJson: string;
  elements: BoardElement[];
}

export interface BoardCommandStackState {
  past: BoardCommand[];
  future: BoardCommand[];
  maxDepth: number;
}

export interface BoardCommandStepResult {
  stack: BoardCommandStackState;
  snapshot: BoardSnapshot;
  appliedCommand: BoardCommand | null;
  strokesChanged: boolean;
  elementsChanged: boolean;
}

export function createBoardCommandStack(maxDepth = 100): BoardCommandStackState {
  return {
    past: [],
    future: [],
    maxDepth: Math.max(1, Math.floor(maxDepth)),
  };
}

export function canUndoCommand(stack: BoardCommandStackState): boolean {
  return stack.past.length > 0;
}

export function canRedoCommand(stack: BoardCommandStackState): boolean {
  return stack.future.length > 0;
}

export function pushBoardCommand(
  stack: BoardCommandStackState,
  command: BoardCommand,
): BoardCommandStackState {
  const nextPast = [...stack.past, command];
  if (nextPast.length > stack.maxDepth) {
    nextPast.splice(0, nextPast.length - stack.maxDepth);
  }
  return {
    ...stack,
    past: nextPast,
    future: [],
  };
}

export function clearBoardCommandStack(stack: BoardCommandStackState): BoardCommandStackState {
  return {
    ...stack,
    past: [],
    future: [],
  };
}

function cloneElements(elements: readonly BoardElement[]): BoardElement[] {
  return elements.map((item) => ({ ...item }));
}

function applyCommand(
  snapshot: BoardSnapshot,
  command: BoardCommand,
  direction: 'undo' | 'redo',
): { snapshot: BoardSnapshot; strokesChanged: boolean; elementsChanged: boolean } {
  switch (command.type) {
    case 'strokes': {
      const nextStrokesJson =
        direction === 'undo' ? command.beforeStrokesJson : command.afterStrokesJson;
      return {
        snapshot: {
          strokesJson: nextStrokesJson,
          elements: cloneElements(snapshot.elements),
        },
        strokesChanged: true,
        elementsChanged: false,
      };
    }

    case 'moveElement': {
      const targetX = direction === 'undo' ? command.fromX : command.toX;
      const targetY = direction === 'undo' ? command.fromY : command.toY;
      const nextElements = snapshot.elements.map((el) =>
        el.id === command.elementId ? { ...el, x: targetX, y: targetY } : { ...el },
      );
      return {
        snapshot: {
          strokesJson: snapshot.strokesJson,
          elements: nextElements,
        },
        strokesChanged: false,
        elementsChanged: true,
      };
    }

    case 'addElement': {
      const nextElements =
        direction === 'undo'
          ? snapshot.elements.filter((el) => el.id !== command.element.id).map((el) => ({ ...el }))
          : [...cloneElements(snapshot.elements), { ...command.element }];
      return {
        snapshot: {
          strokesJson: snapshot.strokesJson,
          elements: nextElements,
        },
        strokesChanged: false,
        elementsChanged: true,
      };
    }

    case 'deleteElement': {
      if (direction === 'undo') {
        const nextElements = cloneElements(snapshot.elements);
        const clampedIndex = Math.min(Math.max(0, command.index), nextElements.length);
        nextElements.splice(clampedIndex, 0, { ...command.element });
        return {
          snapshot: {
            strokesJson: snapshot.strokesJson,
            elements: nextElements,
          },
          strokesChanged: false,
          elementsChanged: true,
        };
      }
      return {
        snapshot: {
          strokesJson: snapshot.strokesJson,
          elements: snapshot.elements
            .filter((el) => el.id !== command.element.id)
            .map((el) => ({ ...el })),
        },
        strokesChanged: false,
        elementsChanged: true,
      };
    }

    case 'updateElementText': {
      const nextText = direction === 'undo' ? command.beforeText : command.afterText;
      const nextElements = snapshot.elements.map((el) =>
        el.id === command.elementId ? { ...el, text: nextText } : { ...el },
      );
      return {
        snapshot: {
          strokesJson: snapshot.strokesJson,
          elements: nextElements,
        },
        strokesChanged: false,
        elementsChanged: true,
      };
    }

    case 'clearAll': {
      if (direction === 'undo') {
        return {
          snapshot: {
            strokesJson: command.beforeStrokesJson,
            elements: cloneElements(command.beforeElements),
          },
          strokesChanged: true,
          elementsChanged: true,
        };
      }
      return {
        snapshot: {
          strokesJson: EMPTY_STROKE_DOCUMENT_JSON,
          elements: [],
        },
        strokesChanged: true,
        elementsChanged: true,
      };
    }
  }
}

export function undoBoardCommand(
  stack: BoardCommandStackState,
  current: BoardSnapshot,
): BoardCommandStepResult {
  if (stack.past.length === 0) {
    return {
      stack,
      snapshot: {
        strokesJson: current.strokesJson,
        elements: cloneElements(current.elements),
      },
      appliedCommand: null,
      strokesChanged: false,
      elementsChanged: false,
    };
  }
  const command = stack.past[stack.past.length - 1]!;
  const nextPast = stack.past.slice(0, -1);
  const nextFuture = [...stack.future, command];
  const applied = applyCommand(current, command, 'undo');
  return {
    stack: { ...stack, past: nextPast, future: nextFuture },
    snapshot: applied.snapshot,
    appliedCommand: command,
    strokesChanged: applied.strokesChanged,
    elementsChanged: applied.elementsChanged,
  };
}

export function redoBoardCommand(
  stack: BoardCommandStackState,
  current: BoardSnapshot,
): BoardCommandStepResult {
  if (stack.future.length === 0) {
    return {
      stack,
      snapshot: {
        strokesJson: current.strokesJson,
        elements: cloneElements(current.elements),
      },
      appliedCommand: null,
      strokesChanged: false,
      elementsChanged: false,
    };
  }
  const command = stack.future[stack.future.length - 1]!;
  const nextFuture = stack.future.slice(0, -1);
  const nextPast = [...stack.past, command];
  const applied = applyCommand(current, command, 'redo');
  return {
    stack: { ...stack, past: nextPast, future: nextFuture },
    snapshot: applied.snapshot,
    appliedCommand: command,
    strokesChanged: applied.strokesChanged,
    elementsChanged: applied.elementsChanged,
  };
}
