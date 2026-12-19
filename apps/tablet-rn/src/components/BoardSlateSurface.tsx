import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Svg, { Defs, Ellipse, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { useV2 } from '../v2/theme';

/**
 * Shared blackboard slate background texture matching approved design `.slate`:
 * Deep slate-green radial gradient (#2a3a33 -> #1c2823 -> #141d19) + subtle chalk dust & eraser streaks.
 * Used by both SharedBoardCanvas and PersonalBoardCanvas fallback surfaces (and behind native overlays).
 */
export const BoardSlateSurface = React.memo(function BoardSlateSurface({
  width,
  height,
  testID,
}: {
  width?: number;
  height?: number;
  testID?: string;
}) {
  const { dark } = useV2();

  // Exact design palette in dark mode; soft warm-slate paper tone in light mode
  const baseMid = dark ? '#2a3a33' : '#e5e3da';
  const baseOuter = dark ? '#1c2823' : '#dcd8ce';
  const baseEdge = dark ? '#141d19' : '#d2cec2';
  const dustColor = dark ? '#ffffff' : '#3b2a22';
  const dustOpacityA = dark ? 0.05 : 0.03;
  const dustOpacityB = dark ? 0.04 : 0.025;
  const streakOpacityA = dark ? 0.035 : 0.022;
  const streakOpacityB = dark ? 0.03 : 0.018;

  const sized = width !== undefined && height !== undefined;

  return (
    <View
      testID={testID}
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: baseEdge, overflow: 'hidden' },
        sized ? { width, height, right: undefined, bottom: undefined } : null,
      ]}
    >
      <Svg
        width="100%"
        height="100%"
        viewBox="0 0 1000 750"
        preserveAspectRatio="xMidYMid slice"
        style={StyleSheet.absoluteFill}
      >
        <Defs>
          <RadialGradient id="slateBase" cx="50%" cy="40%" rx="85%" ry="75%" fx="50%" fy="40%">
            <Stop offset="0%" stopColor={baseMid} stopOpacity="1" />
            <Stop offset="60%" stopColor={baseOuter} stopOpacity="1" />
            <Stop offset="100%" stopColor={baseEdge} stopOpacity="1" />
          </RadialGradient>
          <RadialGradient id="slateDust1" cx="30%" cy="35%" rx="48%" ry="36%">
            <Stop offset="0%" stopColor={dustColor} stopOpacity={dustOpacityA} />
            <Stop offset="70%" stopColor={dustColor} stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id="slateDust2" cx="72%" cy="62%" rx="38%" ry="28%">
            <Stop offset="0%" stopColor={dustColor} stopOpacity={dustOpacityB} />
            <Stop offset="70%" stopColor={dustColor} stopOpacity="0" />
          </RadialGradient>
          <LinearGradient id="slateStreak1" x1="0%" y1="0%" x2="100%" y2="18%">
            <Stop offset="18%" stopColor={dustColor} stopOpacity="0" />
            <Stop offset="24%" stopColor={dustColor} stopOpacity={streakOpacityA} />
            <Stop offset="33%" stopColor={dustColor} stopOpacity="0" />
          </LinearGradient>
          <LinearGradient id="slateStreak2" x1="0%" y1="18%" x2="100%" y2="0%">
            <Stop offset="58%" stopColor={dustColor} stopOpacity="0" />
            <Stop offset="63%" stopColor={dustColor} stopOpacity={streakOpacityB} />
            <Stop offset="71%" stopColor={dustColor} stopOpacity="0" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="1000" height="750" fill="url(#slateBase)" />
        <Ellipse cx="300" cy="262" rx="480" ry="270" fill="url(#slateDust1)" />
        <Ellipse cx="720" cy="465" rx="380" ry="210" fill="url(#slateDust2)" />
        <Rect x="0" y="0" width="1000" height="750" fill="url(#slateStreak1)" />
        <Rect x="0" y="0" width="1000" height="750" fill="url(#slateStreak2)" />
      </Svg>
      {Platform.OS === 'web' && (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: dark ? 0.42 : 0.16,
              backgroundImage:
                "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='300'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 .09 0'/%3E%3C/filter%3E%3Crect width='300' height='300' filter='url(%23n)'/%3E%3C/svg%3E\")",
            } as unknown as object,
          ]}
        />
      )}
    </View>
  );
});
