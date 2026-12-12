import React from 'react';
import { Platform } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

export type IconName =
  | 'pen'
  | 'hl'
  | 'eraser'
  | 'undo'
  | 'redo'
  | 'trash'
  | 'note'
  | 'set'
  | 'full'
  | 'hide'
  | 'mic'
  | 'hand'
  | 'send'
  | 'stop'
  | 'flip'
  | 'zoom'
  | 'check'
  | 'pdf'
  | 'off'
  | 'seal'
  | 'book'
  | 'cards'
  | 'chat'
  | 'manual'
  | 'draft'
  | 'play'
  | 'next'
  | 'back'
  | 'pause'
  | 'reveal'
  | 'restart'
  | 'swap'
  | 'vote'
  | 'x'
  | 'skip'
  | 'all'
  | 'chevLeft'
  | 'chevRight'
  | 'plus'
  | 'search'
  | 'grid'
  | 'carousel'
  | 'more';

const SF_SYMBOLS: Partial<Record<IconName, string>> = {
  book: 'book.closed',
  cards: 'rectangle.stack',
  manual: 'book',
  chat: 'bubble.left.and.bubble.right',
  note: 'doc.text',
  draft: 'pencil.and.outline',
  hide: 'eye.slash',
  set: 'slider.horizontal.3',
  mic: 'mic.fill',
  send: 'paperplane.fill',
  hand: 'hand.raised',
  stop: 'stop.fill',
  seal: 'lock.fill',
  check: 'checkmark',
  zoom: 'plus.magnifyingglass',
  flip: 'arrow.trianglehead.2.counterclockwise.rotate.90',
  pdf: 'arrow.down.doc',
  x: 'xmark',
  pen: 'pencil.tip',
  hl: 'highlighter',
  eraser: 'eraser',
  undo: 'arrow.uturn.backward',
  redo: 'arrow.uturn.forward',
  trash: 'trash',
  search: 'magnifyingglass',
  grid: 'square.grid.2x2',
  carousel: 'rectangle.split.3x1',
  more: 'ellipsis',
};

// SF Symbol -> Android SVG 图标；与 iOS 表共用唯一的语义键，避免图标遗漏。
export const ANDROID_SF_SYMBOLS: Readonly<Record<string, IconName>> = {
  'book.closed': 'book',
  'rectangle.stack': 'cards',
  'book': 'manual',
  'bubble.left.and.bubble.right': 'chat',
  'doc.text': 'note',
  'pencil.and.outline': 'draft',
  'eye.slash': 'hide',
  'slider.horizontal.3': 'set',
  'mic.fill': 'mic',
  'paperplane.fill': 'send',
  'hand.raised': 'hand',
  'stop.fill': 'stop',
  'lock.fill': 'seal',
  'checkmark': 'check',
  'plus.magnifyingglass': 'zoom',
  'arrow.trianglehead.2.counterclockwise.rotate.90': 'flip',
  'arrow.down.doc': 'pdf',
  'xmark': 'x',
  'pencil.tip': 'pen',
  'highlighter': 'hl',
  'eraser': 'eraser',
  'arrow.uturn.backward': 'undo',
  'arrow.uturn.forward': 'redo',
  'trash': 'trash',
  'magnifyingglass': 'search',
  'square.grid.2x2': 'grid',
  'rectangle.split.3x1': 'carousel',
  'ellipsis': 'more',
};

let SymbolViewComp: React.ComponentType<{
  name: string;
  size?: number;
  tintColor?: string;
  fallback?: React.ReactNode;
}> | null = null;

if (Platform.OS === 'ios') {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-symbols');
    if (mod?.SymbolView) SymbolViewComp = mod.SymbolView;
  } catch {
    // fallback to SVG
  }
}

export function AppIcon({
  name,
  size = 18,
  color = COLORS.night.ink,
  strokeWidth = 2,
  preferNativeSymbol = false,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
  preferNativeSymbol?: boolean;
}) {
  const symbol = SF_SYMBOLS[name];
  const androidName = Platform.OS === 'android' && symbol ? ANDROID_SF_SYMBOLS[symbol] ?? name : name;
  const svgFallback = renderSvgIcon(androidName, size, color, strokeWidth);
  if (preferNativeSymbol && Platform.OS === 'ios' && SymbolViewComp && SF_SYMBOLS[name]) {
    const Comp = SymbolViewComp;
    return <Comp name={SF_SYMBOLS[name]!} size={size} tintColor={color} fallback={svgFallback} />;
  }
  return svgFallback;
}

function renderSvgIcon(name: IconName, size: number, color: string, strokeWidth = 2) {
  const common = {
    stroke: color,
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none',
  };

  let inner: React.ReactNode = null;
  switch (name) {
    case 'pen':
      inner = <Path d="M4 20l4-1 11-11-3-3L5 16z" {...common} />;
      break;
    case 'hl':
      inner = <Path d="M9 11l-4 4v4h4l4-4M9 11l6-6 4 4-6 6M9 11l4 4" {...common} />;
      break;
    case 'eraser':
      inner = <Path d="M7 21h10M5 15l9-9 5 5-7 7H8z" {...common} />;
      break;
    case 'undo':
      inner = <Path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" {...common} />;
      break;
    case 'redo':
      inner = <Path d="M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" {...common} />;
      break;
    case 'trash':
      inner = <Path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" {...common} />;
      break;
    case 'note':
      inner = <Path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5" {...common} />;
      break;
    case 'set':
      inner = (
        <>
          <Path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" {...common} />
          <Circle cx={16} cy={6} r={2} {...common} />
          <Circle cx={10} cy={12} r={2} {...common} />
          <Circle cx={18} cy={18} r={2} {...common} />
        </>
      );
      break;
    case 'full':
      inner = <Path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" {...common} />;
      break;
    case 'hide':
      inner = <Path d="M3 3l18 18M10.6 6.1A10 10 0 0 1 21 12a14 14 0 0 1-2.2 3M6.6 6.6A14 14 0 0 0 3 12s3.5 7 9 7a9 9 0 0 0 4.4-1.1" {...common} />;
      break;
    case 'mic':
      inner = (
        <>
          <Rect x={9} y={3} width={6} height={12} rx={3} {...common} />
          <Path d="M5 11a7 7 0 0 0 14 0M12 18v3" {...common} />
        </>
      );
      break;
    case 'hand':
      inner = <Path d="M7 11V6a1.5 1.5 0 0 1 3 0v4M10 10V4.5a1.5 1.5 0 0 1 3 0V10M13 10V5.5a1.5 1.5 0 0 1 3 0V12M16 9.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7L4.5 14a1.5 1.5 0 0 1 2.5-1.7L7 12" {...common} />;
      break;
    case 'send':
      inner = <Path d="M4 12l16-8-6 16-2-7z" {...common} />;
      break;
    case 'stop':
      inner = <Rect x={6} y={6} width={12} height={12} rx={2} {...common} />;
      break;
    case 'flip':
      inner = <Path d="M12 3v18M8 7H4v10h4M16 7h4v10h-4" {...common} />;
      break;
    case 'zoom':
      inner = (
        <>
          <Circle cx={11} cy={11} r={6} {...common} />
          <Path d="M20 20l-4.5-4.5M11 8v6M8 11h6" {...common} />
        </>
      );
      break;
    case 'check':
      inner = <Path d="M5 12l5 5 9-10" {...common} />;
      break;
    case 'pdf':
      inner = <Path d="M12 3v12M7 10l5 5 5-5M5 21h14" {...common} />;
      break;
    case 'off':
      inner = <Path d="M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5-2.7M2 9a15 15 0 0 1 4.4-2.6M19 13a10 10 0 0 0-2-1.4M22 9a15 15 0 0 0-8-3.9" {...common} />;
      break;
    case 'seal':
      inner = (
        <>
          <Rect x={5} y={11} width={14} height={10} rx={2} {...common} />
          <Path d="M8 11V7a4 4 0 0 1 8 0v4" {...common} />
        </>
      );
      break;
    case 'book':
      inner = <Path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 19V5" {...common} />;
      break;
    case 'cards':
      inner = (
        <>
          <Rect x={3} y={7} width={13} height={14} rx={2} {...common} />
          <Path d="M8 3h11a2 2 0 0 1 2 2v11" {...common} />
        </>
      );
      break;
    case 'chat':
      inner = <Path d="M4 5h16v11H9l-5 4z" {...common} />;
      break;
    case 'manual':
      inner = <Path d="M12 6c-2-2-6-2-8-1v14c2-1 6-1 8 1 2-2 6-2 8-1V5c-2-1-6-1-8 1zM12 6v14" {...common} />;
      break;
    case 'draft':
      inner = <Path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" {...common} />;
      break;
    case 'play':
      inner = <Path d="M7 4l12 8-12 8z" {...common} />;
      break;
    case 'next':
      inner = <Path d="M5 4l10 8-10 8zM19 5v14" {...common} />;
      break;
    case 'back':
      inner = <Path d="M19 4L9 12l10 8zM5 5v14" {...common} />;
      break;
    case 'pause':
      inner = <Path d="M8 5v14M16 5v14" {...common} />;
      break;
    case 'reveal':
      inner = (
        <>
          <Path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" {...common} />
          <Circle cx={12} cy={12} r={3} {...common} />
        </>
      );
      break;
    case 'restart':
      inner = <Path d="M4 4v6h6M20 12a8 8 0 1 1-2.3-5.7L4 10" {...common} />;
      break;
    case 'swap':
      inner = <Path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" {...common} />;
      break;
    case 'vote':
      inner = <Path d="M4 12l3 3 6-7M14 15h6M14 9h6" {...common} />;
      break;
    case 'x':
      inner = <Path d="M6 6l12 12M18 6L6 18" {...common} />;
      break;
    case 'skip':
      inner = <Path d="M5 5l10 7-10 7zM18 5v14" {...common} />;
      break;
    case 'all':
      inner = (
        <>
          <Circle cx={9} cy={8} r={3} {...common} />
          <Circle cx={17} cy={9} r={2.5} {...common} />
          <Path d="M3 20a6 6 0 0 1 12 0M15 20a5 5 0 0 1 7 0" {...common} />
        </>
      );
      break;
    case 'chevLeft':
      inner = <Path d="M15 6l-6 6 6 6" {...common} />;
      break;
    case 'chevRight':
      inner = <Path d="M9 6l6 6-6 6" {...common} />;
      break;
    case 'plus':
      inner = <Path d="M12 5v14M5 12h14" {...common} />;
      break;
    case 'search':
      inner = (
        <>
          <Circle cx={11} cy={11} r={6} {...common} />
          <Path d="M20 20l-4.5-4.5" {...common} />
        </>
      );
      break;
    case 'grid':
      inner = (
        <>
          <Rect x={4} y={4} width={7} height={7} rx={1.5} {...common} />
          <Rect x={13} y={4} width={7} height={7} rx={1.5} {...common} />
          <Rect x={4} y={13} width={7} height={7} rx={1.5} {...common} />
          <Rect x={13} y={13} width={7} height={7} rx={1.5} {...common} />
        </>
      );
      break;
    case 'carousel':
      inner = (
        <>
          <Rect x={8} y={5} width={8} height={14} rx={2} {...common} />
          <Path d="M4 8v8M20 8v8" {...common} />
        </>
      );
      break;
    case 'more':
      inner = (
        <>
          <Circle cx={5} cy={12} r={1.6} fill={color} />
          <Circle cx={12} cy={12} r={1.6} fill={color} />
          <Circle cx={19} cy={12} r={1.6} fill={color} />
        </>
      );
      break;
  }

  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      style={Platform.OS === 'web' ? { position: 'relative' } : undefined}
    >
      {inner}
    </Svg>
  );
}

import { COLORS } from '../theme/design';