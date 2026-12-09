import { Blur, Canvas, Group, Oval, vec } from '@shopify/react-native-skia';
import React from 'react';
import { StyleSheet } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

export function AmbientBackdropSkia({
  blobA,
  blobB,
  blobC,
  blob2X,
  blob2Y,
  blob3X,
  blob3Y,
  skiaT1,
  skiaT2,
  skiaT3,
}: {
  blobA: string;
  blobB: string;
  blobC: string;
  blob2X: number;
  blob2Y: number;
  blob3X: number;
  blob3Y: number;
  skiaT1: Readonly<SharedValue<Array<{ translateX: number } | { translateY: number } | { scale: number }>>>;
  skiaT2: Readonly<SharedValue<Array<{ translateX: number } | { translateY: number } | { scale: number }>>>;
  skiaT3: Readonly<SharedValue<Array<{ translateX: number } | { translateY: number } | { scale: number }>>>;
}) {
  return (
    <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Group origin={vec(230, 140)} transform={skiaT1}>
        <Oval x={-80} y={-120} width={620} height={520} color={blobA} opacity={0.55}>
          <Blur blur={80} mode="decal" />
        </Oval>
      </Group>
      <Group origin={vec(blob2X + 260, blob2Y + 230)} transform={skiaT2}>
        <Oval x={blob2X} y={blob2Y} width={520} height={460} color={blobB} opacity={0.55}>
          <Blur blur={80} mode="decal" />
        </Oval>
      </Group>
      <Group origin={vec(blob3X + 190, blob3Y + 190)} transform={skiaT3}>
        <Oval x={blob3X} y={blob3Y} width={380} height={380} color={blobC} opacity={0.55}>
          <Blur blur={80} mode="decal" />
        </Oval>
      </Group>
    </Canvas>
  );
}
