import { LinearGradient as ExpoLinearGradient } from 'expo-linear-gradient';
import React, { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { androidGlassAlpha } from './androidLayout';
import type {
  AndroidGlassRecipe,
  AndroidGlassRole,
  AndroidGlassVariant,
  AndroidLiquidGlassProps,
} from './AndroidLiquidGlass';

export type {
  AndroidGlassRecipe,
  AndroidGlassRole,
  AndroidGlassVariant,
  AndroidLiquidGlassProps,
};

interface SkiaApi {
  Canvas: React.ComponentType<any>;
  RoundedRect: React.ComponentType<any>;
  LinearGradient: React.ComponentType<any>;
  RadialGradient: React.ComponentType<any>;
  vec: (x: number, y: number) => unknown;
}

let cachedSkia: SkiaApi | null | undefined;

function loadSkia(): SkiaApi | null {
  if (cachedSkia !== undefined) return cachedSkia;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@shopify/react-native-skia');
    if (
      mod?.Canvas &&
      mod?.RoundedRect &&
      mod?.LinearGradient &&
      mod?.RadialGradient &&
      typeof mod?.vec === 'function'
    ) {
      cachedSkia = {
        Canvas: mod.Canvas,
        RoundedRect: mod.RoundedRect,
        LinearGradient: mod.LinearGradient,
        RadialGradient: mod.RadialGradient,
        vec: mod.vec,
      };
      return cachedSkia;
    }
  } catch {
    // Skia native bindings may be absent in unit-test environments that do not mock Skia.
  }
  cachedSkia = null;
  return null;
}

/** @internal Test helper to reset cached Skia lookup between mocked modules. */
export function resetSkiaCacheForTests(): void {
  cachedSkia = undefined;
}

function parseHexRgb(color: string | undefined, fallback: [number, number, number]): [number, number, number] {
  if (!color) return fallback;
  const hex = color.trim().replace(/^#/, '');
  if (hex.length === 6 && /^[0-9a-fA-F]{6}$/.test(hex)) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
    ];
  }
  if (hex.length === 3 && /^[0-9a-fA-F]{3}$/.test(hex)) {
    return [
      parseInt(hex[0]! + hex[0]!, 16),
      parseInt(hex[1]! + hex[1]!, 16),
      parseInt(hex[2]! + hex[2]!, 16),
    ];
  }
  return fallback;
}

function rgba(rgb: [number, number, number], alpha: number): string {
  const clamped = Math.max(0, Math.min(1, Number(alpha.toFixed(3))));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamped})`;
}

/**
 * Pure 0kzh/glisse-inspired Liquid Glass visual recipe for Android tablets:
 * - Adaptive day (#ebe8e1) / night (#090c0b) translucency preserving high text/icon contrast
 * - Vertical depth tint + upper-left inner refraction bloom
 * - Directional specular rim bevel + top edge catchlight
 * - Interactive press light sheen
 */
export function resolveAndroidGlassRecipe({
  dark,
  variant = 'regular',
  role = 'chrome',
  baseColor,
  tintColor,
  solidColor,
  veilOpacity,
  reduceTransparency = false,
}: Pick<
  AndroidLiquidGlassProps,
  'dark' | 'variant' | 'role' | 'baseColor' | 'tintColor' | 'solidColor' | 'veilOpacity' | 'reduceTransparency'
>): AndroidGlassRecipe {
  const defaultBase = dark ? '#131816' : '#faf8f3';
  const defaultVeil = dark ? '#090c0b' : '#ebe8e1';
  const resolvedSolid = solidColor ?? baseColor ?? (role === 'veil' ? defaultVeil : defaultBase);
  const opaque = reduceTransparency || variant === 'solid';

  const baseRgb = parseHexRgb(
    baseColor ?? (role === 'veil' ? defaultVeil : defaultBase),
    dark ? [19, 24, 22] : [250, 248, 243],
  );

  let fillTop: string;
  let fillBottom: string;

  if (opaque) {
    fillTop = resolvedSolid;
    fillBottom = resolvedSolid;
  } else if (role === 'modal') {
    const modalFill = tintColor ?? rgba(baseRgb, 0.95);
    fillTop = modalFill;
    fillBottom = modalFill;
  } else if (role === 'veil') {
    const baseOp = veilOpacity ?? (dark ? 0.78 : 0.72);
    const factor = variant === 'clear' ? 0.82 : 1;
    const topOp = Math.min(0.95, baseOp * factor);
    const botOp = Math.min(0.98, (baseOp + 0.08) * factor);
    fillTop = tintColor ?? rgba(baseRgb, topOp);
    fillBottom = tintColor ?? rgba(baseRgb, botOp);
  } else {
    const rawTop = role === 'capsule' || role === 'toolbar'
      ? (dark ? (variant === 'clear' ? 0.56 : 0.76) : (variant === 'clear' ? 0.72 : 0.88))
      : (dark ? (variant === 'clear' ? 0.52 : 0.72) : (variant === 'clear' ? 0.64 : 0.82));
    const rawBottom = rawTop - (dark ? 0.12 : 0.10);
    const [topAlpha, bottomAlpha] = androidGlassAlpha(variant, dark, rawTop, rawBottom);
    fillTop = tintColor ?? rgba(baseRgb, topAlpha);
    fillBottom = tintColor ?? rgba(baseRgb, bottomAlpha);
  }

  const refractionStart = dark
    ? variant === 'clear'
      ? 'rgba(255, 252, 244, 0.16)'
      : 'rgba(255, 250, 240, 0.11)'
    : variant === 'clear'
      ? 'rgba(255, 255, 255, 0.52)'
      : 'rgba(255, 255, 255, 0.38)';
  const refractionEnd = dark ? 'rgba(255, 255, 255, 0)' : 'rgba(255, 255, 255, 0)';

  const rimTop = dark ? 'rgba(255, 248, 236, 0.36)' : 'rgba(255, 255, 255, 0.88)';
  const rimMid = dark ? 'rgba(244, 236, 225, 0.12)' : 'rgba(90, 50, 30, 0.14)';
  const rimBottom = dark ? 'rgba(255, 248, 236, 0.20)' : 'rgba(255, 255, 255, 0.45)';
  const catchlight = dark ? 'rgba(255, 250, 242, 0.26)' : 'rgba(255, 255, 255, 0.78)';

  const sheenStart = dark ? 'rgba(255, 248, 234, 0.20)' : 'rgba(255, 255, 255, 0.42)';
  const sheenEnd = 'rgba(255, 255, 255, 0)';

  return {
    fillTop,
    fillBottom,
    refractionStart,
    refractionEnd,
    rimTop,
    rimMid,
    rimBottom,
    catchlight,
    sheenStart,
    sheenEnd,
    solidColor: resolvedSolid,
    opaque,
  };
}

/**
 * Android-only Skia Liquid Glass layer implementing the 0kzh/glisse visual recipe:
 * bounded Skia Canvas (no expensive full-screen live blur stacks on scrolling lists),
 * crisp specular rim bevel, inner refraction radial bloom, adaptive day/night depth tint,
 * and subtle press light sheen (automatically simplified when Reduce Motion is enabled).
 */
export const AndroidLiquidGlass = React.memo(function AndroidLiquidGlass({
  dark,
  variant = 'regular',
  role = 'chrome',
  borderRadius = 0,
  borderTopLeftRadius,
  borderTopRightRadius,
  borderBottomLeftRadius,
  borderBottomRightRadius,
  baseColor,
  tintColor,
  solidColor,
  veilOpacity,
  pressed = false,
  reduced = false,
  reduceTransparency = false,
  showRim = role !== 'veil',
  testID = 'android-liquid-glass',
}: AndroidLiquidGlassProps) {
  const [size, setSize] = useState({ w: 0, h: 0 });

  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    const nw = Math.round(width);
    const nh = Math.round(height);
    setSize(prev => (prev.w === nw && prev.h === nh ? prev : { w: nw, h: nh }));
  }, []);

  const recipe = useMemo(
    () =>
      resolveAndroidGlassRecipe({
        dark,
        variant,
        role,
        baseColor,
        tintColor,
        solidColor,
        veilOpacity,
        reduceTransparency,
      }),
    [dark, variant, role, baseColor, tintColor, solidColor, veilOpacity, reduceTransparency],
  );

  const rawTL = Math.max(0, borderTopLeftRadius ?? borderRadius);
  const rawTR = Math.max(0, borderTopRightRadius ?? borderRadius);
  const rawBR = Math.max(0, borderBottomRightRadius ?? borderRadius);
  const rawBL = Math.max(0, borderBottomLeftRadius ?? borderRadius);
  const cornerRadiusStyle = useMemo(
    () => ({
      borderTopLeftRadius: rawTL,
      borderTopRightRadius: rawTR,
      borderBottomRightRadius: rawBR,
      borderBottomLeftRadius: rawBL,
    }),
    [rawTL, rawTR, rawBR, rawBL],
  );

  // Clean opaque surface when solid or Reduce Transparency is active.
  if (recipe.opaque) {
    return (
      <View
        testID={testID}
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          cornerRadiusStyle,
          { backgroundColor: recipe.solidColor },
        ]}
      />
    );
  }

  const skia = loadSkia();
  const showSheen = pressed && !reduced;

  if (!skia) {
    return (
      <View
        testID={testID}
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, cornerRadiusStyle, { overflow: 'hidden' }]}
      >
        <ExpoLinearGradient
          pointerEvents="none"
          colors={[recipe.fillTop, recipe.fillBottom]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
        {showRim && (
          <View
            pointerEvents="none"
            style={[
              styles.fallbackRim,
              cornerRadiusStyle,
              {
                borderColor: recipe.rimMid,
                borderTopColor: recipe.rimTop,
              },
            ]}
          />
        )}
        {showSheen && (
          <View
            testID={`${testID}-sheen`}
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: recipe.sheenStart }]}
          />
        )}
      </View>
    );
  }

  // Avoid mounting Skia Canvas or drawing a placeholder 120x48 rect before real layout dimensions are known.
  if (size.w <= 0 || size.h <= 0) {
    return (
      <View
        testID={testID}
        pointerEvents="none"
        onLayout={onLayout}
        style={[
          StyleSheet.absoluteFill,
          cornerRadiusStyle,
          { overflow: 'hidden', backgroundColor: recipe.fillTop },
        ]}
      />
    );
  }

  const { Canvas, RoundedRect, LinearGradient: SkiaLinearGradient, RadialGradient: SkiaRadialGradient, vec } = skia;
  const drawW = size.w;
  const drawH = size.h;
  const maxCorner = Math.min(drawW, drawH) / 2;
  const tl = Math.min(rawTL, maxCorner);
  const tr = Math.min(rawTR, maxCorner);
  const br = Math.min(rawBR, maxCorner);
  const bl = Math.min(rawBL, maxCorner);
  const uniformCorners = tl === tr && tr === br && br === bl;

  const makeRectProps = (x: number, y: number, width: number, height: number, inset = 0) => {
    if (uniformCorners) {
      return { x, y, width, height, r: Math.max(0, tl - inset) };
    }
    const rtl = Math.max(0, tl - inset);
    const rtr = Math.max(0, tr - inset);
    const rbr = Math.max(0, br - inset);
    const rbl = Math.max(0, bl - inset);
    return {
      rect: {
        rect: { x, y, width, height },
        topLeft: { x: rtl, y: rtl },
        topRight: { x: rtr, y: rtr },
        bottomRight: { x: rbr, y: rbr },
        bottomLeft: { x: rbl, y: rbl },
      },
    };
  };

  const fillRectProps = makeRectProps(0, 0, drawW, drawH, 0);
  const rimRectProps = makeRectProps(0.5, 0.5, drawW - 1, drawH - 1, 0.5);

  return (
    <View
      testID={testID}
      pointerEvents="none"
      onLayout={onLayout}
      style={[StyleSheet.absoluteFill, cornerRadiusStyle, { overflow: 'hidden' }]}
    >
      <Canvas style={StyleSheet.absoluteFill}>
        {/* 1. Depth tint & vertical glass gradient */}
        <RoundedRect {...fillRectProps}>
          <SkiaLinearGradient
            start={vec(0, 0)}
            end={vec(0, drawH)}
            colors={[recipe.fillTop, recipe.fillBottom]}
          />
        </RoundedRect>

        {/* 2. Inner refraction radial bloom (0kzh/glisse upper-edge refraction) */}
        <RoundedRect {...fillRectProps}>
          <SkiaRadialGradient
            c={vec(drawW * 0.28, drawH * 0.08)}
            r={Math.max(drawW, drawH) * 0.85}
            colors={[recipe.refractionStart, recipe.refractionEnd]}
          />
        </RoundedRect>

        {/* 3. Subtle interactive press/release light sheen (disabled under Reduce Motion) */}
        {showSheen && (
          <RoundedRect {...fillRectProps}>
            <SkiaLinearGradient
              start={vec(0, 0)}
              end={vec(drawW, drawH)}
              colors={[recipe.sheenStart, recipe.sheenEnd, recipe.sheenStart]}
            />
          </RoundedRect>
        )}

        {/* 4. Crisp specular rim bevel & upper catchlight */}
        {showRim && drawW > 2 && drawH > 2 && (
          <>
            <RoundedRect
              {...rimRectProps}
              style="stroke"
              strokeWidth={1}
            >
              <SkiaLinearGradient
                start={vec(0, 0)}
                end={vec(drawW * 0.35, drawH)}
                colors={[recipe.rimTop, recipe.rimMid, recipe.rimBottom]}
              />
            </RoundedRect>
            <RoundedRect
              x={Math.min(12, drawW * 0.12)}
              y={1}
              width={Math.max(0, drawW - Math.min(24, drawW * 0.24))}
              height={1.25}
              r={1}
              color={recipe.catchlight}
            />
          </>
        )}
      </Canvas>
    </View>
  );
});

const styles = StyleSheet.create({
  fallbackRim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderWidth: 1,
  },
});
