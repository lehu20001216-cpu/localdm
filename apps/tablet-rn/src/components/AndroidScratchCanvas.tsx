import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { Canvas, Picture, Skia } from '@shopify/react-native-skia';
import { loadScratchInk, saveScratchInk, scratchPoint, type ScratchStroke } from '../data/androidScratchInk';
import { useTheme } from '../theme/ThemeContext';
import { stroked } from './unseal/stroke';

/** Android 草稿：坐标归一化，按局/代/角色/页隔离；不改变 PencilKit。 */
export function AndroidScratchCanvas({ storageKey }: { storageKey: string }) {
  const palette = useTheme();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [strokes, setStrokes] = useState<ScratchStroke[]>([]);
  const [draft, setDraft] = useState<ScratchStroke>([]);
  const [ready, setReady] = useState(false);
  const active = useRef(false);
  const loaded = useRef(false);
  const current = useRef<ScratchStroke[]>([]);
  const live = useRef<ScratchStroke>([]);
  const redo = useRef<ScratchStroke[]>([]);
  useEffect(() => {
    active.current = true;
    loaded.current = false;
    void loadScratchInk(storageKey).then(value => {
      if (!active.current) return;
      current.current = value;
      setStrokes(value);
      loaded.current = true;
      setReady(true);
    });
    return () => { active.current = false; loaded.current = false; live.current = []; };
  }, [storageKey]);

  const commit = (next: ScratchStroke[]) => {
    if (!active.current || !loaded.current) return;
    current.current = next;
    setStrokes(next);
    void saveScratchInk(storageKey, next);
  };
  const begin = (x: number, y: number) => {
    if (!loaded.current || !active.current) return;
    const point = scratchPoint(x, y, size.w, size.h);
    if (!point) return;
    live.current = [point];
    setDraft(live.current);
  };
  const extend = (x: number, y: number) => {
    if (!active.current || live.current.length === 0) return;
    const point = scratchPoint(x, y, size.w, size.h);
    if (!point) return;
    live.current = [...live.current, point];
    setDraft(live.current);
  };
  const finish = () => {
    if (!active.current || !live.current.length) return;
    const stroke = live.current;
    live.current = [];
    setDraft([]);
    redo.current = [];
    commit([...current.current, stroke]);
  };
  const gesture = Gesture.Pan()
    .onBegin(e => { runOnJS(begin)(e.x, e.y); })
    .onUpdate(e => { runOnJS(extend)(e.x, e.y); })
    .onFinalize(() => { runOnJS(finish)(); });

  const picture = useMemo(() => {
    const rec = Skia.PictureRecorder();
    const canvas = rec.beginRecording(Skia.XYWHRect(0, 0, Math.max(1, size.w), Math.max(1, size.h)));
    const paint = Skia.Paint();
    paint.setColor(Skia.Color(palette.ink));
    stroked(paint);
    paint.setStrokeWidth(2.5);
    for (const stroke of [...strokes, draft]) {
      const first = stroke[0];
      if (!first) continue;
      if (stroke.length === 1) canvas.drawCircle(first.x * size.w, first.y * size.h, 0.8, paint);
      for (let i = 1; i < stroke.length; i++) {
        const a = stroke[i - 1]!, b = stroke[i]!;
        canvas.drawLine(a.x * size.w, a.y * size.h, b.x * size.w, b.y * size.h, paint);
      }
    }
    return rec.finishRecordingAsPicture();
  }, [size, palette.ink, strokes, draft]);

  return (
    <View style={StyleSheet.absoluteFill}>
      <GestureDetector gesture={gesture}>
        <View style={{ flex: 1 }} onLayout={e => {
          const { width, height } = e.nativeEvent.layout;
          setSize({ w: width, h: height });
        }}>
          {size.w > 0 && size.h > 0 ? (
            <Canvas pointerEvents="none" style={{ width: size.w, height: size.h }}>
              <Picture picture={picture} />
            </Canvas>
          ) : null}
        </View>
      </GestureDetector>
      <View style={{ flexDirection: 'row', justifyContent: 'space-around', padding: 8 }}>
        <Pressable disabled={!ready} onPress={() => {
          const previous = current.current;
          const last = previous[previous.length - 1];
          if (!last) return;
          redo.current = [...redo.current, last];
          commit(previous.slice(0, -1));
        }}><Text style={{ color: palette.ink2 }}>撤销</Text></Pressable>
        <Pressable disabled={!ready} onPress={() => {
          const last = redo.current.pop();
          if (last) commit([...current.current, last]);
        }}><Text style={{ color: palette.ink2 }}>重做</Text></Pressable>
        <Pressable disabled={!ready} onPress={() => {
          redo.current = [];
          commit([]);
        }}><Text style={{ color: palette.warn }}>清空本页</Text></Pressable>
      </View>
    </View>
  );
}
