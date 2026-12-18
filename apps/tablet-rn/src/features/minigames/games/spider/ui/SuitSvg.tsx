import React from 'react';
import Svg, { Path } from 'react-native-svg';
import type { Suit } from '../core';

export const SUIT_LABELS: Readonly<Record<Suit, string>> = {
  spades: '黑桃',
  hearts: '红心',
  clubs: '梅花',
  diamonds: '方片',
};

export interface SuitSvgProps {
  suit: Suit;
  size: number;
  color: string;
}

/**
 * 纯 react-native-svg 自绘四花色矢量图标（黑桃、红心、梅花、方片）。
 */
export const SuitSvg = React.memo(function SuitSvg({ suit, size, color }: SuitSvgProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {suit === 'spades' ? (
        <Path
          d="M12 2 C9.5 6 4 10 4 14 C4 16.8 6.2 18.6 8.5 18.6 C9.8 18.6 10.8 18 11.4 17.2 C11.2 19.2 10.4 20.8 9 22 H15 C13.6 20.8 12.8 19.2 12.6 17.2 C13.2 18 14.2 18.6 15.5 18.6 C17.8 18.6 20 16.8 20 14 C20 10 14.5 6 12 2 Z"
          fill={color}
        />
      ) : null}

      {suit === 'hearts' ? (
        <Path
          d="M12 21.2 C12 21.2 4 15.6 4 9.6 C4 6.5 6.4 4.2 9.1 4.2 C10.7 4.2 11.6 5.1 12 6 C12.4 5.1 13.3 4.2 14.9 4.2 C17.6 4.2 20 6.5 20 9.6 C20 15.6 12 21.2 12 21.2 Z"
          fill={color}
        />
      ) : null}

      {suit === 'clubs' ? (
        <Path
          d="M12 3 C9.8 3 8.2 4.6 8.2 6.8 C8.2 7.8 8.6 8.7 9.2 9.4 C8.4 9.1 7.6 8.9 6.8 8.9 C4.7 8.9 3.2 10.5 3.2 12.6 C3.2 14.7 4.8 16.3 6.9 16.3 C8.4 16.3 9.7 15.5 10.3 14.3 C10.6 17.2 10 19.6 8.6 21.5 H15.4 C14 19.6 13.4 17.2 13.7 14.3 C14.3 15.5 15.6 16.3 17.1 16.3 C19.2 16.3 20.8 14.7 20.8 12.6 C20.8 10.5 19.3 8.9 17.2 8.9 C16.4 8.9 15.6 9.1 14.8 9.4 C15.4 8.7 15.8 7.8 15.8 6.8 C15.8 4.6 14.2 3 12 3 Z"
          fill={color}
        />
      ) : null}

      {suit === 'diamonds' ? (
        <Path d="M12 2.5 L20.5 12 L12 21.5 L3.5 12 Z" fill={color} />
      ) : null}
    </Svg>
  );
});
