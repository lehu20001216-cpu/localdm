import type React from 'react';

export type AndroidGlassVariant = 'clear' | 'regular' | 'solid';
export type AndroidGlassRole = 'chrome' | 'modal' | 'capsule' | 'toolbar' | 'veil';

export interface AndroidGlassRecipe {
  fillTop: string;
  fillBottom: string;
  refractionStart: string;
  refractionEnd: string;
  rimTop: string;
  rimMid: string;
  rimBottom: string;
  catchlight: string;
  sheenStart: string;
  sheenEnd: string;
  solidColor: string;
  opaque: boolean;
}

export interface AndroidLiquidGlassProps {
  dark: boolean;
  variant?: AndroidGlassVariant;
  role?: AndroidGlassRole;
  borderRadius?: number;
  borderTopLeftRadius?: number;
  borderTopRightRadius?: number;
  borderBottomLeftRadius?: number;
  borderBottomRightRadius?: number;
  /** Base panel/background hex color used to harmonize depth tinting */
  baseColor?: string;
  /** Optional explicit tint override */
  tintColor?: string;
  /** Opaque surface color used when variant === 'solid' or reduceTransparency === true */
  solidColor?: string;
  /** Opacity override for veil/backdrop surfaces */
  veilOpacity?: number;
  /** Subtle interactive press sheen feedback (disabled when reduced === true) */
  pressed?: boolean;
  /** Reduce Motion accessibility preference */
  reduced?: boolean;
  /** Reduce Transparency accessibility preference */
  reduceTransparency?: boolean;
  /** Whether to draw the specular rim bevel */
  showRim?: boolean;
  testID?: string;
}

// Metro resolves AndroidLiquidGlass.android.tsx on Android; iOS and Web keep a zero-cost no-op without importing Skia.
export const AndroidLiquidGlass: React.FC<AndroidLiquidGlassProps> = () => null;
