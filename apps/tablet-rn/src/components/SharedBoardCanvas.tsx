import { requireNativeViewManager } from 'expo-modules-core';
import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { KeyboardAvoidingView, PanResponder, Platform, StyleSheet, View } from 'react-native';
import { BoardCanvasBridge, isNativeBoardCanvasAvailable } from '../data/nativeBridge';
import {
  computeBoardStrokesRenderSignature,
  parseNativeBoardStrokesJson,
  serializeBoardStrokesToNativeJson,
  type BoardRect,
  type BoardStroke,
} from '../data/personalBoardStore';
import type { SharedBoardStroke } from '../data/sharedBoardStore';
import { canJump, cardFace, ItemMenu, LassoBox, NoteEditor, PasteBubble, tiltOf, type BoardCardDisplay, type BoardItem } from '../v3/BoardItems';
import { MARK, useV3 } from '../v3/theme';
import { selectInPolygon, type Vec2 } from './boardStrokeGeometry';
import { contentRect, SkiaBoardCanvas, type SkiaBoardCanvasProps, type SkiaBoardHandle } from './SkiaBoardCanvas';

export type SharedBoardToolMode = 'scroll' | 'pen' | 'eraser' | 'lasso' | 'text';
export type SharedBoardCardDisplay = BoardCardDisplay;

export interface NativeBoardViewport {
  offsetX: number;
  offsetY: number;
  zoomScale: number;
}

const zoomOf = (v: NativeBoardViewport) => (Number.isFinite(v.zoomScale) && v.zoomScale > 0 ? v.zoomScale : 1);

export function nativeViewportToWorld(vx: number, vy: number, viewport: NativeBoardViewport): Vec2 {
  const k = zoomOf(viewport);
  return { x: Math.round((vx + viewport.offsetX) / k), y: Math.round((vy + viewport.offsetY) / k) };
}

export function nativeWorldRectToViewport(rect: BoardRect, viewport: NativeBoardViewport): { left: number; top: number; width: number; height: number } {
  const k = zoomOf(viewport);
  return { left: rect.x * k - viewport.offsetX, top: rect.y * k - viewport.offsetY, width: rect.width * k, height: rect.height * k };
}

export interface BoardHandle {
  /** 整块看全 */
  fit: () => void;
  /** 挪到这件东西跟前 */
  focus: (id: string) => void;
  /** 眼前这一块的正中，新贴的东西放这里 */
  center: () => Vec2;
  /** 把眼前的黑板拍成图，返回 PNG 的 base64 */
  image: () => Promise<string | null>;
}

export interface SharedBoardCanvasProps extends Omit<SkiaBoardCanvasProps, 'handle' | 'size' | 'onBlank' | 'onMenu' | 'onBlankHold'> {
  handle?: React.Ref<BoardHandle>;
  canUndo?: boolean;
  canRedo?: boolean;
  hasClipboardItem: boolean;
  onSyncNativeOwnStrokes?: (strokes: BoardStroke[]) => void;
  onDeleteStroke: (strokeId: string) => void;
  onCopyElement: (element: BoardItem) => void;
  onPasteAt: (x: number, y: number) => void;
  onSystemUndoRedo?: (action: 'undo' | 'redo') => void;
  /** 苹果笔双击 */
  onPencilTap?: () => void;
}

function getNativeBoardView(): React.ComponentType<Record<string, unknown>> | null {
  if (Platform.OS !== 'ios' || !isNativeBoardCanvasAvailable()) return null;
  try {
    return requireNativeViewManager('LocalDmBoardCanvas') as React.ComponentType<Record<string, unknown>> | null;
  } catch {
    return null;
  }
}

export function isSharedBoardNativeActive(): boolean {
  return Boolean(getNativeBoardView());
}

type Menu = ({ item: BoardItem } | { stroke: SharedBoardStroke }) & { at: Vec2 };

/** 大家的和我的共用这一块画布：iPad 走原生苹果笔画布，安卓和网页走 Skia。 */
export function SharedBoardCanvas(p: SharedBoardCanvasProps) {
  const { items, ownStrokes, otherStrokes, currentRoleId, resolveCardDisplay } = p;
  const { c } = useV3();
  const NativeBoardView = useMemo(getNativeBoardView, []);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [menu, setMenu] = useState<Menu | null>(null);
  const [paste, setPaste] = useState<{ world: Vec2; at: Vec2 } | null>(null);
  const root = useRef<React.ComponentRef<typeof View>>(null), touched = useRef(false);
  const surface = useRef<SkiaBoardHandle>(null);
  // 只记一笔动过手了，手势照样往下传
  const touch = () => { touched.current = true; return false; };
  const closePops = () => { setMenu(null); setPaste(null); };

  // 卡片按原图的长宽比画，老存档里存的高不准
  const shown = useMemo(() => items.map(item => {
    const ratio = item.kind === 'card' && item.cardId ? cardFace(resolveCardDisplay(item.cardId)).ratio : null;
    return ratio ? { ...item, height: Math.round(item.width / ratio) } : item;
  }), [items, resolveCardDisplay]);
  const all = useMemo(() => contentRect(shown, [...ownStrokes, ...otherStrokes]), [shown, ownStrokes, otherStrokes]);

  useImperativeHandle(p.handle, () => ({
    fit: () => { touched.current = true; if (all) surface.current?.show(all); },
    focus: id => { touched.current = true; const item = shown.find(x => x.id === id); if (item) surface.current?.show(item); },
    center: () => surface.current?.center() ?? { x: 0, y: 0 },
    image: async () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { makeImageFromView } = require('@shopify/react-native-skia') as typeof import('@shopify/react-native-skia');
      const shot = await makeImageFromView(root as unknown as Parameters<typeof makeImageFromView>[0]);
      return shot?.encodeToBase64() ?? null;
    },
  }), [all, shown]);

  // 刚打开、还没动过手时，先挪到有东西的地方
  const nativeReady = useRef(false), [ready, setReady] = useState(!NativeBoardView);
  useEffect(() => {
    if (touched.current || !ready || !size.width || !all) return;
    const far = all.width > size.width * 1.7 || all.height > size.height * 1.7;
    surface.current?.show(far ? shown.at(-1) ?? all : all);
  }, [all, ready, shown, size.width, size.height]);

  const isMine = (roleId: string) => !!currentRoleId && roleId === currentRoleId;
  const common = {
    ...p, items: shown, handle: surface, size, onBlank: closePops,
    onMenu: (target: { item: BoardItem } | { stroke: SharedBoardStroke }, at: Vec2) => { setPaste(null); setMenu({ ...target, at }); },
    onBlankHold: (world: Vec2, at: Vec2) => { if (p.hasClipboardItem) { setMenu(null); setPaste({ world, at }); } },
  };
  const owner = menu && ('item' in menu ? menu.item : menu.stroke).authorRoleId;
  const actions = !menu ? [] : 'item' in menu ? [
    { key: 'copy', label: '复制', onPress: () => p.onCopyElement(menu.item) },
    ...(p.onJumpToSource && canJump(menu.item) ? [{ key: 'source', label: '翻到出处', onPress: () => p.onJumpToSource!(menu.item) }] : []),
    ...(isMine(menu.item.authorRoleId) ? [{ key: 'delete', label: '拿掉', onPress: () => p.onDeleteElement(menu.item.id) }] : []),
  ] : isMine(menu.stroke.authorRoleId) ? [{ key: 'delete', label: '擦掉这一笔', onPress: () => p.onDeleteStroke(menu.stroke.id) }] : [];

  return (
    <View ref={root} collapsable={false} testID={NativeBoardView ? 'shared-board-native-container' : 'shared-board-canvas'} onStartShouldSetResponderCapture={touch} {...(Platform.OS === 'web' && ({ onWheel: touch } as object))}
      onLayout={({ nativeEvent: { layout } }) => setSize({ width: layout.width, height: layout.height })} style={[styles.root, { backgroundColor: c.bg }]}>
      {NativeBoardView
        ? <NativeBoard {...common} View={NativeBoardView} onReady={() => { if (!nativeReady.current) { nativeReady.current = true; setReady(true); } }} />
        : <SkiaBoardCanvas {...common} />}
      {menu && (actions.length > 0 || !isMine(owner!)) && (
        <ItemMenu x={menu.at.x} y={menu.at.y} size={size} actions={actions} onClose={() => setMenu(null)}
          title={isMine(owner!) ? null : `${p.resolveRoleName(owner!)}${'item' in menu && menu.item.kind !== 'text' ? '贴的' : '写的'}`} />
      )}
      {paste && p.hasClipboardItem && (
        <PasteBubble x={Math.min(paste.at.x, Math.max(16, size.width - 140))} y={paste.at.y} onPress={() => { p.onPasteAt(paste.world.x, paste.world.y); setPaste(null); }} />
      )}
    </View>
  );
}

type NativeEvent = { nativeEvent?: Record<string, unknown> };
const num = (v: unknown, or = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : or);

function NativeBoard({ View: Canvas, onReady, ...p }: SkiaBoardCanvasProps & Omit<SharedBoardCanvasProps, 'handle'> & { View: React.ComponentType<Record<string, unknown>>; onReady: () => void }) {
  const { items, ownStrokes, otherStrokes, toolMode, lassoSelection, currentRoleId, resolveRoleName, resolveCardDisplay } = p;
  const [instanceId] = useState(() => `shared-board-${Math.random().toString(36).slice(2, 10)}`);
  const [viewport, setViewport] = useState<NativeBoardViewport>({ offsetX: 0, offsetY: 0, zoomScale: 1 });
  const [mounted, setMounted] = useState(false);
  const [editing, setEditing] = useState<BoardItem | null>(null);
  const [box, setBox] = useState<BoardRect | null>(null);
  const live = useRef({ ...p, viewport });
  live.current = { ...p, viewport };

  const track = (e?: NativeEvent) => {
    const { offsetX, offsetY, zoomScale } = e?.nativeEvent ?? {};
    setViewport(old => ({ offsetX: num(offsetX, old.offsetX), offsetY: num(offsetY, old.offsetY), zoomScale: num(zoomScale) > 0 ? num(zoomScale) : old.zoomScale }));
  };
  const toWorld = (x: number, y: number) => nativeViewportToWorld(x, y, live.current.viewport);
  useImperativeHandle(p.handle, () => ({
    show: r => { void BoardCanvasBridge.showRect(instanceId, r); },
    center: () => toWorld(live.current.size.width / 2, live.current.size.height / 2),
  }), [instanceId]);

  // 只有笔迹真的变了才写回原生，免得来回打转
  const ownSig = useMemo(() => computeBoardStrokesRenderSignature(ownStrokes), [ownStrokes]);
  const applied = useRef<string | null>(null);
  const applyOwn = () => {
    applied.current = ownSig;
    if (ownStrokes.length) void BoardCanvasBridge.applyStrokes(instanceId, serializeBoardStrokesToNativeJson(ownStrokes));
    else void BoardCanvasBridge.clearCanvas(instanceId);
  };
  useEffect(() => { if (ownSig !== applied.current) applyOwn(); });
  useEffect(() => { void BoardCanvasBridge.syncUndoState(instanceId, !!p.canUndo, !!p.canRedo); }, [instanceId, mounted, p.canUndo, p.canRedo]);

  const othersJson = useMemo(() => serializeBoardStrokesToNativeJson(otherStrokes), [otherStrokes]);
  const itemsJson = useMemo(() => JSON.stringify(items.map(item => {
    const own = !!currentRoleId && item.authorRoleId === currentRoleId;
    const base = { id: item.id, kind: item.kind, x: item.x, y: item.y, width: item.width, height: item.height, own, tilt: tiltOf(item), autoWidth: !!item.autoWidth, authorLabel: own ? undefined : resolveRoleName(item.authorRoleId) };
    if (item.kind !== 'card') return { ...base, text: [item.quote, item.text].filter(Boolean).join('\n\n'), imageDataUri: item.imageDataUri ?? undefined, sourceLabel: item.sourceLabel ?? undefined };
    const display = item.cardId ? resolveCardDisplay(item.cardId) : null, face = cardFace(display);
    const name = display?.card?.displayName || item.sourceLabel || '线索卡';
    return { ...base, text: face.recalled ? '已收回' : face.visible ? name : `${name}\n未翻开`, imageDataUri: face.uri ?? undefined, imageHeaders: face.uri ? face.headers : undefined, recalled: face.recalled, showBack: face.back };
  })), [items, currentRoleId, resolveRoleName, resolveCardDisplay]);

  const find = (e?: NativeEvent) => items.find(x => x.id === e?.nativeEvent?.id);
  /** 刚放上去还没写字的便签，不写就收走 */
  const drop = (item: BoardItem) => { if (!item.text && !item.quote && item.authorRoleId === currentRoleId) p.onDeleteElement(item.id); };

  // 圈和放便签盖一层在上面，原生画布这时不接手势
  const cover = useMemo(() => {
    let from: Vec2 | null = null, area: BoardRect | null = null;
    const to = (x: number, y: number) => {
      const q = toWorld(x, y);
      from ??= q;
      area = { x: Math.min(from.x, q.x), y: Math.min(from.y, q.y), width: Math.abs(q.x - from.x), height: Math.abs(q.y - from.y) };
      setBox(area);
    };
    const reset = () => { from = null; area = null; setBox(null); };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: e => { reset(); live.current.onBlank(); to(e.nativeEvent.locationX, e.nativeEvent.locationY); },
      onPanResponderMove: e => to(e.nativeEvent.locationX, e.nativeEvent.locationY),
      onPanResponderRelease: () => {
        const r = area, l = live.current;
        reset();
        if (!r) return;
        if (l.toolMode === 'lasso') {
          if (r.width < 16 || r.height < 16) return;
          const corners = [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y }, { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height }];
          l.onSelectLasso(selectInPolygon(l.items, [...l.otherStrokes, ...l.ownStrokes], corners));
        } else {
          const drawn = r.width >= 18 && r.height >= 18, rect = drawn ? r : { x: r.x, y: r.y, width: 200, height: 52 };
          const id = l.onCreateTextBox?.(rect, !drawn);
          if (typeof id === 'string' && l.currentRoleId) setEditing({ id, kind: 'text', authorRoleId: l.currentRoleId, ...rect, text: '', createdAt: 0, updatedAt: 0 });
        }
      },
      onPanResponderTerminate: reset,
    });
    // 都经 live 读最新的
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <Canvas
        instanceId={instanceId}
        style={StyleSheet.absoluteFill}
        tool={toolMode === 'eraser' ? 'eraser' : 'pen'}
        penColor={p.penColor}
        allowFingerDrawing={false}
        readOnly={toolMode === 'lasso' || toolMode === 'text'}
        elementsJson={itemsJson}
        readOnlyStrokesJson={othersJson}
        onReady={(e?: NativeEvent) => { track(e); setMounted(true); applyOwn(); onReady(); }}
        onViewportChanged={track}
        onDrawingCommitted={(e: NativeEvent) => {
          const raw = e?.nativeEvent?.json;
          if (typeof raw !== 'string' || !p.onSyncNativeOwnStrokes) return;
          const strokes = parseNativeBoardStrokesJson(raw);
          applied.current = computeBoardStrokesRenderSignature(strokes);
          p.onSyncNativeOwnStrokes(strokes);
        }}
        onElementMoved={(e: NativeEvent) => { const { id, x, y } = e?.nativeEvent ?? {}; if (typeof id === 'string' && typeof x === 'number' && typeof y === 'number') p.onMoveElement(id, x, y); }}
        onElementLongPress={(e: NativeEvent) => { const item = find(e), v = e?.nativeEvent; if (item) p.onMenu({ item }, { x: num(v?.viewX, item.x), y: num(v?.viewY, item.y) }); }}
        onBlankTap={() => { p.onBlank(); if (lassoSelection) p.onClearLasso(); }}
        onBlankLongPress={(e: NativeEvent) => { const v = e?.nativeEvent; p.onBlankHold({ x: Math.round(num(v?.x, 48)), y: Math.round(num(v?.y, 48)) }, { x: Math.max(16, num(v?.viewX, 48)), y: Math.max(16, num(v?.viewY, 48)) }); }}
        onElementSelected={(e: NativeEvent) => {
          const item = find(e);
          p.onBlank();
          if (item?.kind === 'text') setEditing(item);
          else if (item?.cardId && resolveCardDisplay(item.cardId).card) p.onOpenCard?.(item.cardId);
        }}
        onElementJumpSource={(e: NativeEvent) => { const item = find(e); if (item && canJump(item)) p.onJumpToSource?.(item); }}
        onPencilTap={p.onPencilTap}
        onSystemUndoRedo={(e: NativeEvent) => { const a = e?.nativeEvent?.action; if (a === 'undo' || a === 'redo') p.onSystemUndoRedo?.(a); }}
      />
      {(toolMode === 'lasso' || toolMode === 'text') && (
        <View testID="shared-board-native-lasso-overlay" style={StyleSheet.absoluteFill} {...cover.panHandlers}>
          {box && <View testID="shared-board-lasso-draft" pointerEvents="none" style={[styles.draft, nativeWorldRectToViewport(box, viewport)]} />}
        </View>
      )}
      {lassoSelection && (
        <LassoBox rect={nativeWorldRectToViewport(lassoSelection.rect, viewport)} count={{ items: lassoSelection.elementIds.length, strokes: (lassoSelection.strokeIds ?? lassoSelection.ownStrokeIds).length }}
          onMove={(dx, dy) => p.onMoveLasso(Math.round(dx / zoomOf(viewport)), Math.round(dy / zoomOf(viewport)))} onCopy={p.onCopyLasso} onClear={p.onClearLasso} />
      )}
      {editing && (
        <KeyboardAvoidingView behavior="height" pointerEvents="box-none" style={[StyleSheet.absoluteFill, { zIndex: 60 }]}>
          <NoteEditor item={editing} onCancel={() => { drop(editing); setEditing(null); }}
            onSave={text => { if (!text) drop(editing); else if (text !== (editing.text ?? '')) p.onUpdateElementText(editing.id, text); setEditing(null); }} />
        </KeyboardAvoidingView>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: 'hidden' },
  draft: { position: 'absolute', borderWidth: 1.5, borderStyle: 'dashed', borderColor: MARK, borderRadius: 8 },
});
