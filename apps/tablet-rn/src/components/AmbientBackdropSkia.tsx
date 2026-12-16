import { Blur, Canvas, Group, Oval, vec } from '@shopify/react-native-skia';
import React from 'react';
import { StyleSheet } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

export function AmbientBackdropSkia({
  blobA,
  blobB,
  blobC,
  blob1X,
  blob1Y,
  blob2X,
  blob2Y,
  blob3X,
  blob3Y,
  primaryOpacity,
  secondaryOpacity,
  skiaT1,
  skiaT2,
  skiaT3,
}: {
  blobA: string;
  blobB: string;
  blobC: string;
  blob1X: number;
  blob1Y: number;
  blob2X: number;
  blob2Y: number;
  blob3X: number;
  blob3Y: number;
  primaryOpacity: number;
  secondaryOpacity: number;
  skiaT1: Readonly<SharedValue<Array<{ translateX: number } | { translateY: number } | { scale: number }>>>;
  skiaT2: Readonly<SharedValue<Array<{ translateX: number } | { translateY: number } | { scale: number }>>>;
  skiaT3: Readonly<SharedValue<Array<{ translateX: number } | { translateY: number } | { scale: number }>>>;
}) {
  return (
    <Canvas pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Group origin={vec(blob1X + 280, blob1Y + 240)} transform={skiaT1}>
        <Oval x={blob1X} y={blob1Y} width={560} height={480} color={blobA} opacity={primaryOpacity}>
          <Blur blur={100} mode="decal" />
        </Oval>
      </Group>
      <Group origin={vec(blob2X + 260, blob2Y + 230)} transform={skiaT2}>
        <Oval x={blob2X} y={blob2Y} width={520} height={460} color={blobB} opacity={secondaryOpacity}>
          <Blur blur={100} mode="decal" />
        </Oval>
      </Group>
      <Group origin={vec(blob3X + 220, blob3Y + 210)} transform={skiaT3}>
        <Oval x={blob3X} y={blob3Y} width={440} height={420} color={blobC} opacity={secondaryOpacity}>
          <Blur blur={100} mode="decal" />
        </Oval>
      </Group>
    </Canvas>
  );
}
