import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BoardSpikeBridge,
  BoardSpikeNativeView,
  isBoardSpikeNativeAvailable,
  type BoardDrawingCommittedEvent,
  type BoardElement,
  type BoardElementMovedEvent,
  type BoardElementSelectedEvent,
  type BoardElementTextChangedEvent,
  type BoardReadyEvent,
  type BoardSystemUndoRedoEvent,
  type BoardTouchTelemetryEvent,
} from '../../../modules/localdm-pencil-kit/src';
import {
  canRedoCommand,
  canUndoCommand,
  createBoardCommandStack,
  pushBoardCommand,
  redoBoardCommand,
  undoBoardCommand,
  type BoardCommandStackState,
} from './boardCommandStack';
import {
  createSampleStrokeDocument,
  EMPTY_STROKE_DOCUMENT_JSON,
  formatByteSize,
  measureStrokeDocumentStats,
  parseBoardStrokeDocument,
  serializeBoardStrokeDocument,
} from './boardStrokeCodec';

export interface BoardSpikeScreenProps {
  onClose: () => void;
}

type CompareLayout = 'off' | 'horizontal' | 'vertical';

interface RoundtripReport {
  modeLabel: string;
  strokeCount: number;
  pointCount: number;
  byteLength: number;
  serializeMs: number;
  deserializeMs: number;
  totalMs: number;
  previewJson: string;
}

interface ChecklistItem {
  key: 'b8' | 'b9' | 'b10';
  badge: string;
  title: string;
  hint: string;
}

const CHECKLIST_ITEMS: readonly ChecklistItem[] = [
  {
    key: 'b8',
    badge: '边界 8',
    title: '手指拖图时 Pencil 照常写',
    hint: '单指先滚动画布；长按贴图/文字框约 0.5 秒再拖动；Pencil 落在空白或图上都直接写字',
  },
  {
    key: 'b9',
    badge: '边界 9',
    title: '系统撤销钮 & 三指左滑进自做栈',
    hint: '交替写字、拖图、删图，点工具盘撤销钮或三指左滑，应按真实顺序一步步撤回',
  },
  {
    key: 'b10',
    badge: '边界 10',
    title: '点阵拆解拼回墨水不走样',
    hint: '点「左右对照 / 上下对照 / 原地重建」，核对笔锋、粗细、透明度、颜色与耗时体积',
  },
];

function createInitialElements(): BoardElement[] {
  return [
    {
      id: 'sticker-1',
      kind: 'sticker',
      x: 920,
      y: 620,
      width: 240,
      height: 165,
      title: '示例贴图 · 现场平面图',
      text: '手指长按约 0.5 秒可拖动；用 Apple Pencil 直接在上面圈画测试不抢手势。',
      sourceLabel: '示例线索卡',
    },
    {
      id: 'text-1',
      kind: 'text',
      x: 1210,
      y: 640,
      width: 260,
      height: 155,
      title: '示例文字框（双击编辑）',
      text: '19:30 停电前谁进过书房？\n双击可打字或系统手写转文字，长按 0.5 秒拖动。',
      sourceLabel: '文字框',
    },
  ];
}

export function BoardSpikeScreen({ onClose }: BoardSpikeScreenProps) {
  const insets = useSafeAreaInsets();
  const nativeAvailable = useMemo(() => isBoardSpikeNativeAvailable(), []);

  const [elements, setElements] = useState<BoardElement[]>(() => createInitialElements());
  const [strokesJson, setStrokesJson] = useState<string>(EMPTY_STROKE_DOCUMENT_JSON);
  const [selectedElementId, setSelectedElementId] = useState<string>('');
  const [commandStack, setCommandStack] = useState<BoardCommandStackState>(() =>
    createBoardCommandStack(100),
  );

  const [allowFingerDrawing, setAllowFingerDrawing] = useState(false);
  const [showToolPicker, setShowToolPicker] = useState(true);
  const [compareLayout, setCompareLayout] = useState<CompareLayout>('off');
  const [compareReady, setCompareReady] = useState(false);
  const [compareStrokesJson, setCompareStrokesJson] = useState<string>(EMPTY_STROKE_DOCUMENT_JSON);
  const [compareApplySeq, setCompareApplySeq] = useState(0);
  const [roundtripReport, setRoundtripReport] = useState<RoundtripReport | null>(null);
  const [showJsonPreview, setShowJsonPreview] = useState(false);

  const [checkedMap, setCheckedMap] = useState<Record<'b8' | 'b9' | 'b10', boolean>>({
    b8: false,
    b9: false,
    b10: false,
  });
  const [eventLog, setEventLog] = useState<string>('就绪：可在黑板上写字、长按约 0.5 秒拖图，并用系统撤销验证自做命令栈。');

  const elementsRef = useRef(elements);
  elementsRef.current = elements;
  const strokesJsonRef = useRef(strokesJson);
  strokesJsonRef.current = strokesJson;
  const stackRef = useRef(commandStack);
  stackRef.current = commandStack;
  const nextIdSeqRef = useRef(2);
  const pendingCompareMetaRef = useRef<{
    mode: 'horizontal' | 'vertical';
    strokeCount: number;
    pointCount: number;
    byteLength: number;
    serializeMs: number;
    previewJson: string;
  } | null>(null);

  const elementsJson = useMemo(() => JSON.stringify(elements), [elements]);
  const currentStats = useMemo(() => measureStrokeDocumentStats(strokesJson), [strokesJson]);
  const canUndo = canUndoCommand(commandStack);
  const canRedo = canRedoCommand(commandStack);

  // Sync unified command stack availability back to native bridged UndoManager
  // so PKToolPicker undo/redo buttons and iOS 3-finger swipe stay accurate.
  useEffect(() => {
    if (!nativeAvailable) return;
    void BoardSpikeBridge.syncUndoState('primary', canUndo, canRedo);
  }, [nativeAvailable, canUndo, canRedo]);

  // Apply comparison strokes only after the "compare" native view has mounted and fired onReady.
  useEffect(() => {
    if (!nativeAvailable || compareLayout === 'off' || !compareReady) return;
    let cancelled = false;
    void BoardSpikeBridge.applyStrokes('compare', compareStrokesJson).then((applied) => {
      if (cancelled || !applied || applied.applied === false) return;
      const meta = pendingCompareMetaRef.current;
      if (!meta) return;
      const deserializeMs = applied.deserializeMs;
      const totalMs = meta.serializeMs + deserializeMs;
      setRoundtripReport({
        modeLabel:
          meta.mode === 'horizontal'
            ? '左右同屏对照（左原迹 / 右点阵重建）'
            : '上下同屏对照（上原迹 / 下点阵重建）',
        strokeCount: meta.strokeCount,
        pointCount: meta.pointCount,
        byteLength: meta.byteLength,
        serializeMs: meta.serializeMs,
        deserializeMs,
        totalMs,
        previewJson: meta.previewJson,
      });
      setEventLog(
        `边界 10 对照就绪：${meta.strokeCount} 笔 / ${meta.pointCount} 点 · 体积 ${formatByteSize(meta.byteLength)} · 往返 ${totalMs.toFixed(1)}ms`,
      );
    });
    return () => {
      cancelled = true;
    };
  }, [nativeAvailable, compareLayout, compareReady, compareStrokesJson, compareApplySeq]);

  const handleCompareReady = useCallback((event: BoardReadyEvent) => {
    if (event.instanceId === 'compare') {
      setCompareReady(true);
    }
  }, []);

  const performUndo = useCallback(
    (sourceLabel: string) => {
      const result = undoBoardCommand(stackRef.current, {
        strokesJson: strokesJsonRef.current,
        elements: elementsRef.current,
      });
      if (!result.appliedCommand) {
        setEventLog(`${sourceLabel}：命令栈为空，没有可撤回的操作`);
        return;
      }
      stackRef.current = result.stack;
      setCommandStack(result.stack);
      if (result.elementsChanged) {
        elementsRef.current = result.snapshot.elements;
        setElements(result.snapshot.elements);
      }
      if (result.strokesChanged) {
        strokesJsonRef.current = result.snapshot.strokesJson;
        setStrokesJson(result.snapshot.strokesJson);
        if (nativeAvailable) {
          void BoardSpikeBridge.applyStrokes('primary', result.snapshot.strokesJson);
        }
      }
      setEventLog(
        `${sourceLabel}：已撤回「${result.appliedCommand.label}」（剩余可撤 ${result.stack.past.length} / 可重做 ${result.stack.future.length}）`,
      );
    },
    [nativeAvailable],
  );

  const performRedo = useCallback(
    (sourceLabel: string) => {
      const result = redoBoardCommand(stackRef.current, {
        strokesJson: strokesJsonRef.current,
        elements: elementsRef.current,
      });
      if (!result.appliedCommand) {
        setEventLog(`${sourceLabel}：没有可重做的操作`);
        return;
      }
      stackRef.current = result.stack;
      setCommandStack(result.stack);
      if (result.elementsChanged) {
        elementsRef.current = result.snapshot.elements;
        setElements(result.snapshot.elements);
      }
      if (result.strokesChanged) {
        strokesJsonRef.current = result.snapshot.strokesJson;
        setStrokesJson(result.snapshot.strokesJson);
        if (nativeAvailable) {
          void BoardSpikeBridge.applyStrokes('primary', result.snapshot.strokesJson);
        }
      }
      setEventLog(
        `${sourceLabel}：已重做「${result.appliedCommand.label}」（剩余可撤 ${result.stack.past.length} / 可重做 ${result.stack.future.length}）`,
      );
    },
    [nativeAvailable],
  );

  const handleDrawingCommitted = useCallback((event: BoardDrawingCommittedEvent) => {
    const label =
      event.actionKind === 'erase'
        ? '橡皮擦除笔画'
        : event.actionKind === 'modify'
          ? '调整笔画'
          : '新增一笔';
    const nextStack = pushBoardCommand(stackRef.current, {
      type: 'strokes',
      actionKind: event.actionKind,
      beforeStrokesJson: event.beforeJson,
      afterStrokesJson: event.afterJson,
      label,
    });
    stackRef.current = nextStack;
    strokesJsonRef.current = event.afterJson;
    setCommandStack(nextStack);
    setStrokesJson(event.afterJson);
    setEventLog(
      `已入栈「${label}」· 共 ${event.strokeCount} 笔 / ${event.pointCount} 点（点阵 ${formatByteSize(event.byteLength)}，拆分 ${event.serializeMs.toFixed(1)}ms）`,
    );
  }, []);

  const handleElementMoved = useCallback((event: BoardElementMovedEvent) => {
    const target = elementsRef.current.find((item) => item.id === event.id);
    if (!target) return;
    const nextElements = elementsRef.current.map((item) =>
      item.id === event.id ? { ...item, x: event.toX, y: event.toY } : item,
    );
    const label = `拖动${target.kind === 'sticker' ? '贴图' : '文字框'}「${target.title}」`;
    const nextStack = pushBoardCommand(stackRef.current, {
      type: 'moveElement',
      elementId: event.id,
      elementTitle: target.title,
      fromX: event.fromX,
      fromY: event.fromY,
      toX: event.toX,
      toY: event.toY,
      label,
    });
    elementsRef.current = nextElements;
    stackRef.current = nextStack;
    setElements(nextElements);
    setCommandStack(nextStack);
    setEventLog(
      `已入栈「${label}」（从 (${Math.round(event.fromX)}, ${Math.round(event.fromY)}) 移至 (${Math.round(event.toX)}, ${Math.round(event.toY)})）`,
    );
  }, []);

  const handleElementSelected = useCallback((event: BoardElementSelectedEvent) => {
    setSelectedElementId(event.id);
  }, []);

  const handleElementTextChanged = useCallback((event: BoardElementTextChangedEvent) => {
    const target = elementsRef.current.find((item) => item.id === event.id);
    if (!target || target.text === event.text) return;
    const nextElements = elementsRef.current.map((item) =>
      item.id === event.id ? { ...item, text: event.text } : item,
    );
    const nextStack = pushBoardCommand(stackRef.current, {
      type: 'updateElementText',
      elementId: event.id,
      beforeText: target.text,
      afterText: event.text,
      label: `编辑文字框「${target.title}」`,
    });
    elementsRef.current = nextElements;
    stackRef.current = nextStack;
    setElements(nextElements);
    setCommandStack(nextStack);
    setEventLog(`已入栈「编辑文字框」`);
  }, []);

  const handleSystemUndoRedo = useCallback(
    (event: BoardSystemUndoRedoEvent) => {
      const sourceText = '系统撤销（工具盘按钮 / 三指手势）';
      if (event.direction === 'undo') {
        performUndo(sourceText);
      } else {
        performRedo(sourceText);
      }
    },
    [performRedo, performUndo],
  );

  const handleTouchTelemetry = useCallback((event: BoardTouchTelemetryEvent) => {
    if (event.event === 'ink_begin' && event.whileDraggingElement) {
      setEventLog('边界 8 实测命中：手指拖动贴图的同时，Apple Pencil 正在正常写字！');
    } else if (event.event === 'finger_drag_began') {
      setEventLog('手指长按满 0.5 秒：已进入贴图/文字框拖动模式（此时仍可用 Pencil 写字）');
    }
  }, []);

  const addElement = useCallback((kind: 'sticker' | 'text') => {
    const seq = nextIdSeqRef.current;
    nextIdSeqRef.current += 1;
    const offset = (seq % 5) * 32;
    const created: BoardElement =
      kind === 'sticker'
        ? {
            id: `sticker-${seq}`,
            kind: 'sticker',
            x: 960 + offset,
            y: 660 + offset,
            width: 230,
            height: 155,
            title: `新增贴图 #${seq}`,
            text: '长按 0.5 秒拖动，测试与 Pencil 写字及统一撤销栈联动。',
            sourceLabel: `线索卡 #${seq}`,
          }
        : {
            id: `text-${seq}`,
            kind: 'text',
            x: 1180 + offset,
            y: 680 + offset,
            width: 245,
            height: 145,
            title: `新增文字框 #${seq}`,
            text: '双击可输入文字或使用系统手写转文字。',
            sourceLabel: '文字框',
          };
    const nextElements = [...elementsRef.current, created];
    const label = `添加${kind === 'sticker' ? '贴图' : '文字框'}「${created.title}」`;
    const nextStack = pushBoardCommand(stackRef.current, {
      type: 'addElement',
      element: created,
      label,
    });
    elementsRef.current = nextElements;
    stackRef.current = nextStack;
    setElements(nextElements);
    setSelectedElementId(created.id);
    setCommandStack(nextStack);
    setEventLog(`已入栈「${label}」`);
  }, []);

  const deleteSelectedElement = useCallback(() => {
    if (!selectedElementId) {
      setEventLog('请先用手指轻点选中一个贴图或文字框，再点删除。');
      return;
    }
    const index = elementsRef.current.findIndex((item) => item.id === selectedElementId);
    if (index < 0) return;
    const removed = elementsRef.current[index]!;
    const nextElements = elementsRef.current.filter((item) => item.id !== selectedElementId);
    const label = `删除${removed.kind === 'sticker' ? '贴图' : '文字框'}「${removed.title}」`;
    const nextStack = pushBoardCommand(stackRef.current, {
      type: 'deleteElement',
      element: removed,
      index,
      label,
    });
    elementsRef.current = nextElements;
    stackRef.current = nextStack;
    setElements(nextElements);
    setSelectedElementId('');
    setCommandStack(nextStack);
    setEventLog(`已入栈「${label}」（点系统撤销或三指左滑可找回）`);
  }, [selectedElementId]);

  const handleClearAll = useCallback(() => {
    const beforeStrokes = strokesJsonRef.current;
    const beforeEls = elementsRef.current;
    if (beforeStrokes === EMPTY_STROKE_DOCUMENT_JSON && beforeEls.length === 0) {
      setEventLog('画布已经是空的。');
      return;
    }
    const nextStack = pushBoardCommand(stackRef.current, {
      type: 'clearAll',
      beforeStrokesJson: beforeStrokes,
      beforeElements: beforeEls,
      label: '清空黑板',
    });
    stackRef.current = nextStack;
    strokesJsonRef.current = EMPTY_STROKE_DOCUMENT_JSON;
    elementsRef.current = [];
    setCommandStack(nextStack);
    setStrokesJson(EMPTY_STROKE_DOCUMENT_JSON);
    setElements([]);
    setSelectedElementId('');
    setCompareStrokesJson(EMPTY_STROKE_DOCUMENT_JSON);
    if (nativeAvailable) {
      void BoardSpikeBridge.clearCanvas('primary');
      if (compareLayout !== 'off') {
        void BoardSpikeBridge.clearCanvas('compare');
      }
    }
    setEventLog('已入栈「清空黑板」（点系统撤销或三指左滑可一键恢复全部笔画和贴图）');
  }, [nativeAvailable, compareLayout]);

  const runRoundtripComparison = useCallback(
    async (mode: 'horizontal' | 'vertical' | 'inplace') => {
      if (!nativeAvailable) {
        const sampleDoc =
          strokesJsonRef.current === EMPTY_STROKE_DOCUMENT_JSON
            ? createSampleStrokeDocument()
            : parseBoardStrokeDocument(strokesJsonRef.current);
        const startMs = Date.now();
        const serialized = serializeBoardStrokeDocument(sampleDoc);
        const reparsed = parseBoardStrokeDocument(serialized);
        const canonical = serializeBoardStrokeDocument(reparsed);
        const elapsed = Math.max(0.1, Date.now() - startMs);
        const stats = measureStrokeDocumentStats(canonical);
        strokesJsonRef.current = canonical;
        setStrokesJson(canonical);
        setCompareStrokesJson(canonical);
        if (mode !== 'inplace') setCompareLayout(mode);
        setRoundtripReport({
          modeLabel: mode === 'inplace' ? '原地重建（非原生预览）' : '同屏对照（非原生预览）',
          strokeCount: stats.strokeCount,
          pointCount: stats.pointCount,
          byteLength: stats.byteLength,
          serializeMs: elapsed * 0.5,
          deserializeMs: elapsed * 0.5,
          totalMs: elapsed,
          previewJson: canonical.slice(0, 600),
        });
        setEventLog('非 iPad 真机环境：已完成 TS 点阵 JSON 序列化与反序列化往返校验。');
        return;
      }

      if (mode === 'inplace') {
        const res = await BoardSpikeBridge.roundtripRebuild('primary');
        if (!res) return;
        const normalized = serializeBoardStrokeDocument(parseBoardStrokeDocument(res.json));
        strokesJsonRef.current = normalized;
        setStrokesJson(normalized);
        setRoundtripReport({
          modeLabel: '原地清空并用 PKStrokePath 重建',
          strokeCount: res.strokeCount,
          pointCount: res.pointCount,
          byteLength: res.byteLength,
          serializeMs: res.serializeMs,
          deserializeMs: res.deserializeMs,
          totalMs: res.totalMs,
          previewJson: normalized.slice(0, 600),
        });
        setEventLog(
          `边界 10 原地重建完成：${res.strokeCount} 笔 / ${res.pointCount} 点 · 体积 ${formatByteSize(res.byteLength)} · 总耗时 ${res.totalMs.toFixed(1)}ms`,
        );
        return;
      }

      const exported = await BoardSpikeBridge.exportStrokes('primary');
      if (!exported) return;
      const normalized = serializeBoardStrokeDocument(parseBoardStrokeDocument(exported.json));
      pendingCompareMetaRef.current = {
        mode,
        strokeCount: exported.strokeCount,
        pointCount: exported.pointCount,
        byteLength: exported.byteLength,
        serializeMs: exported.serializeMs,
        previewJson: normalized.slice(0, 600),
      };
      setCompareLayout(mode);
      setCompareStrokesJson(normalized);
      setCompareApplySeq((seq) => seq + 1);
      setEventLog('正在等待对照黑板就绪并重建点阵笔画...');
    },
    [nativeAvailable],
  );

  const toggleChecklist = useCallback((key: 'b8' | 'b9' | 'b10') => {
    setCheckedMap((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  return (
    <View
      testID="board-spike-screen"
      style={[styles.root, { paddingTop: Math.max(12, insets.top), paddingBottom: Math.max(10, insets.bottom) }]}
    >
      {/* 顶部标题与关闭 */}
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <Text style={styles.title}>黑板真机小样（第 0 步 · 边界 8 / 9 / 10）</Text>
          <Text style={styles.subtitle}>
            {nativeAvailable
              ? 'iPad 原生 PencilKit 已连接 · iOS 16.4+ 兼容模式（未用 PaperKit）'
              : `当前为 ${Platform.OS} 非原生环境 · 可验命令栈与点阵 JSON，真机手感请在 iPad dev-client 实测`}
          </Text>
        </View>
        <Pressable
          testID="board-spike-close-btn"
          accessibilityRole="button"
          accessibilityLabel="关闭黑板小样"
          onPress={onClose}
          style={styles.closeBtn}
        >
          <Text style={styles.closeBtnText}>返回主界面</Text>
        </Pressable>
      </View>

      {/* 三项实测清单引导条 */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.checklistScroll}
        contentContainerStyle={styles.checklistRow}
      >
        {CHECKLIST_ITEMS.map((item) => {
          const checked = checkedMap[item.key];
          return (
            <Pressable
              key={item.key}
              testID={`board-spike-check-${item.key}`}
              accessibilityRole="checkbox"
              accessibilityState={{ checked }}
              onPress={() => toggleChecklist(item.key)}
              style={[styles.checkCard, checked && styles.checkCardDone]}
            >
              <View style={styles.checkCardTop}>
                <Text style={[styles.checkBadge, checked && styles.checkBadgeDone]}>
                  {checked ? `已通过 ${item.badge}` : item.badge}
                </Text>
                <Text style={styles.checkTitle}>{item.title}</Text>
              </View>
              <Text style={styles.checkHint} numberOfLines={2}>
                {item.hint}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {/* 操作工具栏 */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.toolbarScroll}
        contentContainerStyle={styles.toolbarRow}
      >
        <ActionChip
          testID="board-spike-finger-toggle"
          label={allowFingerDrawing ? '手指书写：开' : '手指书写：关'}
          active={allowFingerDrawing}
          onPress={() => setAllowFingerDrawing((v) => !v)}
        />
        <ActionChip
          testID="board-spike-picker-toggle"
          label={showToolPicker ? '工具盘：显示' : '工具盘：隐藏'}
          active={showToolPicker}
          onPress={() => {
            const next = !showToolPicker;
            setShowToolPicker(next);
            if (nativeAvailable) {
              void BoardSpikeBridge.setToolPickerVisible('primary', next);
            }
          }}
        />
        <ActionChip
          testID="board-spike-undo-btn"
          label={`撤销 (${commandStack.past.length})`}
          disabled={!canUndo}
          onPress={() => performUndo('顶部撤销钮')}
        />
        <ActionChip
          testID="board-spike-redo-btn"
          label={`重做 (${commandStack.future.length})`}
          disabled={!canRedo}
          onPress={() => performRedo('顶部重做钮')}
        />
        <ActionChip
          testID="board-spike-add-sticker"
          label="+ 示例贴图"
          onPress={() => addElement('sticker')}
        />
        <ActionChip
          testID="board-spike-add-text"
          label="+ 文字框"
          onPress={() => addElement('text')}
        />
        <ActionChip
          testID="board-spike-delete-selected"
          label="删选中元素"
          disabled={!selectedElementId}
          onPress={deleteSelectedElement}
        />
        <ActionChip
          testID="board-spike-compare-horizontal"
          label="点阵重建对照（左右）"
          active={compareLayout === 'horizontal'}
          onPress={() => void runRoundtripComparison('horizontal')}
        />
        <ActionChip
          testID="board-spike-compare-vertical"
          label="点阵重建对照（上下）"
          active={compareLayout === 'vertical'}
          onPress={() => void runRoundtripComparison('vertical')}
        />
        <ActionChip
          testID="board-spike-rebuild-inplace"
          label="原地清空重建"
          onPress={() => void runRoundtripComparison('inplace')}
        />
        {compareLayout !== 'off' ? (
          <ActionChip
            testID="board-spike-compare-close"
            label="收起对照屏"
            onPress={() => {
              pendingCompareMetaRef.current = null;
              setCompareReady(false);
              setCompareLayout('off');
            }}
          />
        ) : null}
        <ActionChip
          testID="board-spike-reset-zoom"
          label="重置视角"
          onPress={() => {
            if (nativeAvailable) {
              void BoardSpikeBridge.resetZoom('primary');
              if (compareLayout !== 'off') void BoardSpikeBridge.resetZoom('compare');
            }
          }}
        />
        <ActionChip
          testID="board-spike-clear-all"
          label="清空黑板"
          onPress={handleClearAll}
        />
      </ScrollView>

      {/* 主画布 & 点阵重建对照区 */}
      <View
        style={[
          styles.canvasStage,
          compareLayout === 'horizontal' ? styles.stageHorizontal : styles.stageVertical,
        ]}
      >
        <View style={styles.canvasPane}>
          <View style={styles.paneLabelBar}>
            <Text style={styles.paneLabelText}>
              {compareLayout === 'off' ? '主黑板（原迹 · 可写可拖）' : '原迹黑板（实时操作）'}
            </Text>
            <Text style={styles.paneMetaText}>
              {currentStats.strokeCount} 笔 · {currentStats.pointCount} 点 · {elements.length} 个元素
            </Text>
          </View>
          {nativeAvailable ? (
            <BoardSpikeNativeView
              instanceId="primary"
              allowFingerDrawing={allowFingerDrawing}
              showToolPicker={showToolPicker}
              readOnly={false}
              elementsJson={elementsJson}
              selectedElementId={selectedElementId}
              style={styles.nativeCanvas}
              onDrawingCommitted={handleDrawingCommitted}
              onElementMoved={handleElementMoved}
              onElementSelected={handleElementSelected}
              onElementTextChanged={handleElementTextChanged}
              onSystemUndoRedo={handleSystemUndoRedo}
              onTouchTelemetry={handleTouchTelemetry}
            />
          ) : (
            <View testID="board-spike-fallback-canvas" style={styles.fallbackCanvas}>
              <Text style={styles.fallbackTitle}>黑板原生画布占位区（需 iPad dev-client 实测）</Text>
              <Text style={styles.fallbackDesc}>
                当前已载入 {elements.length} 个示例元素、{currentStats.strokeCount} 笔点阵数据。
                在 iPad dev-client 上将挂载原生 PKCanvasView + 贴图/文字框层 + 桥接撤销栈。
              </Text>
              <View style={styles.fallbackElementsRow}>
                {elements.map((el) => (
                  <Pressable
                    key={el.id}
                    testID={`fallback-el-${el.id}`}
                    onPress={() => setSelectedElementId(el.id)}
                    style={[
                      styles.fallbackElCard,
                      selectedElementId === el.id && styles.fallbackElCardSelected,
                    ]}
                  >
                    <Text style={styles.fallbackElTitle}>{el.title}</Text>
                    <Text style={styles.fallbackElMeta}>
                      ({Math.round(el.x)}, {Math.round(el.y)})
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
        </View>

        {compareLayout !== 'off' ? (
          <View style={styles.canvasPane}>
            <View style={styles.paneLabelBar}>
              <Text style={styles.paneLabelText}>点阵 JSON 重建迹（PKStrokePath 拼回 · 只读对照）</Text>
              <Text style={styles.paneMetaText}>
                {roundtripReport
                  ? `${roundtripReport.strokeCount} 笔 · ${formatByteSize(roundtripReport.byteLength)} · ${roundtripReport.totalMs.toFixed(1)}ms`
                  : '等待点阵重建'}
              </Text>
            </View>
            {nativeAvailable ? (
              <BoardSpikeNativeView
                instanceId="compare"
                allowFingerDrawing={false}
                showToolPicker={false}
                readOnly
                elementsJson={elementsJson}
                selectedElementId=""
                style={styles.nativeCanvas}
                onReady={handleCompareReady}
              />
            ) : (
              <View testID="board-spike-fallback-compare" style={styles.fallbackCanvas}>
                <Text style={styles.fallbackTitle}>点阵重建对照区（非原生占位）</Text>
                <Text style={styles.fallbackDesc}>
                  已通过跨端点阵 JSON 往返解析，共 {roundtripReport?.strokeCount ?? 0} 笔 /{' '}
                  {roundtripReport?.pointCount ?? 0} 个采样点。
                </Text>
              </View>
            )}
          </View>
        ) : null}
      </View>

      {/* 底部实时遥测与点阵指标条 */}
      <View style={styles.footerBar}>
        <View style={styles.footerTopRow}>
          <Text testID="board-spike-event-log" style={styles.eventLogText} numberOfLines={2}>
            {eventLog}
          </Text>
          {roundtripReport ? (
            <Pressable
              testID="board-spike-toggle-json"
              onPress={() => setShowJsonPreview((v) => !v)}
              style={styles.jsonToggleBtn}
            >
              <Text style={styles.jsonToggleText}>
                {showJsonPreview ? '收起点阵 JSON' : '看点阵 JSON'}
              </Text>
            </Pressable>
          ) : null}
        </View>
        {roundtripReport ? (
          <Text testID="board-spike-roundtrip-metrics" style={styles.metricsText}>
            {roundtripReport.modeLabel} · 体积 {formatByteSize(roundtripReport.byteLength)} · 拆解{' '}
            {roundtripReport.serializeMs.toFixed(1)}ms + 拼回 {roundtripReport.deserializeMs.toFixed(1)}ms = 总{' '}
            {roundtripReport.totalMs.toFixed(1)}ms（不依赖苹果私有 PKDrawing 二进制）
          </Text>
        ) : null}
        {showJsonPreview && roundtripReport ? (
          <Text style={styles.jsonPreviewText} numberOfLines={3}>
            {roundtripReport.previewJson}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function ActionChip({
  label,
  active = false,
  disabled = false,
  testID,
  onPress,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  testID?: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      testID={testID}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      onPress={onPress}
      style={[
        styles.chip,
        active && styles.chipActive,
        disabled && styles.chipDisabled,
      ]}
    >
      <Text style={[styles.chipText, active && styles.chipTextActive, disabled && styles.chipTextDisabled]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0e1915',
    paddingHorizontal: 14,
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  titleBlock: {
    flex: 1,
  },
  title: {
    color: '#f5efe2',
    fontSize: 17,
    fontWeight: '700',
  },
  subtitle: {
    color: '#9db3a8',
    fontSize: 12,
    marginTop: 2,
  },
  closeBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: 'rgba(237, 209, 154, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(237, 209, 154, 0.45)',
  },
  closeBtnText: {
    color: '#edd19a',
    fontSize: 13,
    fontWeight: '600',
  },
  checklistScroll: {
    maxHeight: 74,
  },
  checklistRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'stretch',
  },
  checkCard: {
    width: 300,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  checkCardDone: {
    backgroundColor: 'rgba(237, 209, 154, 0.12)',
    borderColor: 'rgba(237, 209, 154, 0.5)',
  },
  checkCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  checkBadge: {
    color: '#edd19a',
    fontSize: 11,
    fontWeight: '700',
  },
  checkBadgeDone: {
    color: '#8ce3b0',
  },
  checkTitle: {
    color: '#f2ece0',
    fontSize: 12,
    fontWeight: '600',
  },
  checkHint: {
    color: '#a8bbb1',
    fontSize: 11,
    lineHeight: 15,
  },
  toolbarScroll: {
    maxHeight: 40,
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
  },
  chipActive: {
    backgroundColor: 'rgba(237, 209, 154, 0.22)',
    borderColor: '#edd19a',
  },
  chipDisabled: {
    opacity: 0.42,
  },
  chipText: {
    color: '#e8e2d5',
    fontSize: 12,
    fontWeight: '600',
  },
  chipTextActive: {
    color: '#edd19a',
  },
  chipTextDisabled: {
    color: '#8f9e96',
  },
  canvasStage: {
    flex: 1,
    gap: 8,
    minHeight: 220,
  },
  stageHorizontal: {
    flexDirection: 'row',
  },
  stageVertical: {
    flexDirection: 'column',
  },
  canvasPane: {
    flex: 1,
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    backgroundColor: '#12211b',
  },
  paneLabelBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: 'rgba(0, 0, 0, 0.28)',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  paneLabelText: {
    color: '#edd19a',
    fontSize: 12,
    fontWeight: '600',
  },
  paneMetaText: {
    color: '#a8bbb1',
    fontSize: 11,
  },
  nativeCanvas: {
    flex: 1,
  },
  fallbackCanvas: {
    flex: 1,
    padding: 16,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
  },
  fallbackTitle: {
    color: '#f2ece0',
    fontSize: 14,
    fontWeight: '600',
  },
  fallbackDesc: {
    color: '#9db3a8',
    fontSize: 12,
    textAlign: 'center',
    maxWidth: 460,
  },
  fallbackElementsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 6,
  },
  fallbackElCard: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  fallbackElCardSelected: {
    borderColor: '#edd19a',
    backgroundColor: 'rgba(237, 209, 154, 0.16)',
  },
  fallbackElTitle: {
    color: '#f2ece0',
    fontSize: 12,
    fontWeight: '600',
  },
  fallbackElMeta: {
    color: '#a8bbb1',
    fontSize: 11,
    marginTop: 2,
  },
  footerBar: {
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: 'rgba(0, 0, 0, 0.34)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    gap: 4,
  },
  footerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  eventLogText: {
    flex: 1,
    color: '#e8e2d5',
    fontSize: 12,
  },
  metricsText: {
    color: '#edd19a',
    fontSize: 11,
  },
  jsonToggleBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(237, 209, 154, 0.14)',
  },
  jsonToggleText: {
    color: '#edd19a',
    fontSize: 11,
    fontWeight: '600',
  },
  jsonPreviewText: {
    color: '#9db3a8',
    fontSize: 10,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
});
