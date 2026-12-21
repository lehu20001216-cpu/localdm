import type { SFSymbol } from 'expo-symbols';
import React from 'react';
import { Platform } from 'react-native';

type SvgPrimitives = {
  Svg: React.ComponentType<Record<string, unknown>>;
  Circle: React.ComponentType<Record<string, unknown>>;
  Path: React.ComponentType<Record<string, unknown>>;
  Rect: React.ComponentType<Record<string, unknown>>;
  Line: React.ComponentType<Record<string, unknown>>;
};

let svgCache: SvgPrimitives | null | undefined;
function getSvgPrimitives(): SvgPrimitives | null {
  if (svgCache !== undefined) return svgCache;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-svg') as Partial<{ default: SvgPrimitives['Svg'] } & SvgPrimitives>;
    svgCache = mod?.default && mod?.Circle && mod?.Path && mod?.Rect
      ? {
          Svg: mod.default,
          Circle: mod.Circle,
          Path: mod.Path,
          Rect: mod.Rect,
          Line: mod.Line ?? mod.Path,
        }
      : null;
  } catch {
    svgCache = null;
  }
  return svgCache;
}

type SymbolViewComponent = React.ComponentType<{
  name: SFSymbol;
  size?: number;
  tintColor?: string;
  weight?: 'regular';
  fallback?: React.ReactNode;
}>;

let symbolViewCache: SymbolViewComponent | null | undefined;
function getSymbolView(): SymbolViewComponent | null {
  if (symbolViewCache !== undefined) return symbolViewCache;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-symbols') as { SymbolView?: SymbolViewComponent };
    symbolViewCache = mod?.SymbolView ?? null;
  } catch {
    symbolViewCache = null;
  }
  return symbolViewCache;
}

type Shape = {
  d?: string;
  c?: [number, number, number];
  r?: [number, number, number, number, number];
  fill?: boolean;
};

const STAR_PATH = 'M12 2.5 14.9 8.4l6.5.9-4.7 4.6 1.1 6.5L12 17.3 6.2 20.4l1.1-6.5-4.7-4.6 6.5-.9Z';

const V3_ICONS = {
  mic: {
    sf: 'mic',
    shapes: [
      { r: [9, 2, 6, 12, 3] },
      { d: 'M19 10v2a7 7 0 0 1-14 0v-2' },
      { d: 'M12 19v3' },
    ],
  },
  settings: {
    sf: 'slider.horizontal.3',
    shapes: [
      { d: 'M14 17H5M19 7h-9' },
      { c: [17, 17, 3] },
      { c: [7, 7, 3] },
    ],
  },
  x: {
    sf: 'xmark',
    shapes: [{ d: 'M18 6 6 18M6 6l12 12' }],
  },
  search: {
    sf: 'magnifyingglass',
    shapes: [
      { d: 'm21 21-4.34-4.34' },
      { c: [11, 11, 8] },
    ],
  },
  grid: {
    sf: 'square.grid.2x2',
    shapes: [
      { r: [3, 3, 7, 7, 1] },
      { r: [14, 3, 7, 7, 1] },
      { r: [14, 14, 7, 7, 1] },
      { r: [3, 14, 7, 7, 1] },
    ],
  },
  pen: {
    sf: 'pencil',
    shapes: [
      { d: 'M21.17 6.81a2.82 2.82 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5z' },
    ],
  },
  share: {
    sf: 'square.and.arrow.up',
    shapes: [
      { d: 'M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8' },
      { d: 'M16 6l-4-4-4 4' },
      { d: 'M12 2v13' },
    ],
  },
  more: {
    sf: 'ellipsis',
    shapes: [
      { c: [5, 12, 1] },
      { c: [12, 12, 1] },
      { c: [19, 12, 1] },
    ],
  },
  undo: {
    sf: 'arrow.uturn.backward',
    shapes: [
      { d: 'M9 14 4 9l5-5' },
      { d: 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11' },
    ],
  },
  redo: {
    sf: 'arrow.uturn.forward',
    shapes: [
      { d: 'm15 14 5-5-5-5' },
      { d: 'M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13' },
    ],
  },
  devices: {
    sf: 'ipad',
    shapes: [
      { r: [4, 2, 16, 20, 2] },
      { d: 'M12 18h.01' },
    ],
  },
  offline: {
    sf: 'wifi.slash',
    shapes: [
      { d: 'M12 20h.01M8.5 16.429a5 5 0 0 1 7 0M5 12.859a10 10 0 0 1 5.17-2.69M19 12.859a10 10 0 0 0-2.007-1.523M2 8.82a15 15 0 0 1 4.177-2.643M22 8.82a15 15 0 0 0-11.288-3.764M2 2l20 20' },
    ],
  },
  reconnect: {
    sf: 'arrow.clockwise',
    shapes: [{ d: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5' }],
  },
  star: {
    sf: 'star',
    shapes: [{ d: STAR_PATH }],
  },
  starFill: {
    sf: 'star.fill',
    shapes: [{ d: STAR_PATH, fill: true }],
  },
  lightbulb: {
    sf: 'lightbulb',
    shapes: [
      { d: 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5' },
      { d: 'M9 18h6M10 22h4' },
    ],
  },
  attach: {
    sf: 'rectangle.stack',
    shapes: [
      { d: 'M4 7h16M7 3h10' },
      { r: [3, 11, 18, 10, 2] },
    ],
  },
  send: {
    sf: 'arrow.up',
    shapes: [
      { d: 'M12 19V5' },
      { d: 'm5 12 7-7 7 7' },
    ],
  },
  pause: {
    sf: 'pause',
    shapes: [
      { r: [6, 4, 4, 16, 1] },
      { r: [14, 4, 4, 16, 1] },
    ],
  },
  rotateCcw: {
    sf: 'arrow.counterclockwise',
    shapes: [
      { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' },
      { d: 'M3 3v5h5' },
    ],
  },
  monitor: {
    sf: 'desktopcomputer',
    shapes: [
      { r: [2, 3, 20, 14, 2] },
      { d: 'M8 21h8M12 17v4' },
    ],
  },
  userPlus: {
    sf: 'person.badge.plus',
    shapes: [
      { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' },
      { c: [9, 7, 4] },
      { d: 'M19 8v6M22 11h-6' },
    ],
  },
  trash: {
    sf: 'trash',
    shapes: [
      { d: 'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2' },
    ],
  },
} satisfies Record<string, { sf: SFSymbol; shapes: Shape[] }>;

export type V3IconName = keyof typeof V3_ICONS;

export function V3Icon({
  name,
  size = 22,
  color,
  strokeWidth = 1.6,
}: {
  name: V3IconName;
  size?: number;
  color: string;
  strokeWidth?: number;
}) {
  const icon: { sf: SFSymbol; shapes: Shape[] } = V3_ICONS[name];
  const strokeProps = {
    fill: 'none' as const,
    stroke: color,
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  const svg = getSvgPrimitives();
  const drawn = svg ? (
    <svg.Svg width={size} height={size} viewBox="0 0 24 24" {...strokeProps}>
      {icon.shapes.map((p, k) =>
        p.d ? (
          <svg.Path key={k} d={p.d} {...strokeProps} fill={p.fill ? color : 'none'} />
        ) : p.c ? (
          <svg.Circle key={k} cx={p.c[0]} cy={p.c[1]} r={p.c[2]} {...strokeProps} />
        ) : (
          <svg.Rect key={k} x={p.r![0]} y={p.r![1]} width={p.r![2]} height={p.r![3]} rx={p.r![4]} {...strokeProps} />
        ),
      )}
    </svg.Svg>
  ) : null;

  if (Platform.OS !== 'ios') return drawn;
  const SymbolView = getSymbolView();
  if (!SymbolView) return drawn;
  return <SymbolView name={icon.sf} size={size} tintColor={color} weight="regular" fallback={drawn} />;
}
