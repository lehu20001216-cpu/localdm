import React, { createContext, useContext, useEffect } from 'react';
import { Platform, useColorScheme } from 'react-native';
import type { Stage, TableUi } from '../data/models';
import { useAppSelector } from '../data/useAppSelector';
import { DAY_PALETTE, NIGHT_PALETTE, type Palette } from './tokens';

import { samePalette, type PalettePair } from '../../../../design/tokens/runtimePalette';
import { alpha } from './design';
import { APP_GLASS } from './appColors';

export function mergePalette(isDark: boolean, overrides?: PalettePair): Palette {
  const base = isDark ? NIGHT_PALETTE : DAY_PALETTE;
  const p = isDark ? overrides?.dark : overrides?.light;
  if (!p) return base;
  const glass = isDark ? APP_GLASS.night : APP_GLASS.day;
  return {
    ...base,
    bg: p.bg, deep: p.deep, panel: p.panel, high: p.high, ink: p.ink, ink2: p.ink2, ink3: p.ink3,
    line: p.line, controlBorder: alpha(p.ink, 0.52), paper: p.paper, paperInk: p.paperInk, brass: p.brass, brassHi: p.brass, on: p.onBrass,
    glow: p.high, inkFaint: alpha(p.ink, glass.faint),
    glassFillTop: alpha(p.panel, glass.fill), glassFillBottom: alpha(p.bg, glass.fill),
    glassBorder: alpha(p.ink, glass.border), glassHighlight: alpha(p.ink, glass.highlight),
  };
}

// A partially refreshed or previous table cannot tint an unselected lobby.
export function currentTablePalette(
  stage: Stage, session: string | null, generation: number, ui?: TableUi,
): PalettePair | undefined {
  return stage === 'inGame' && session && session === ui?.sessionId && generation === ui.contentGeneration
    ? ui.paletteOverrides : undefined;
}

const ThemeContext = createContext<Palette>(NIGHT_PALETTE);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const themePref = useAppSelector((app) => app.themePref);
  const sys = useColorScheme();
  const isDark =
    themePref === 'dark'
      ? true
      : themePref === 'light'
        ? false
        : sys !== 'light';
  const overrides = useAppSelector((app) => currentTablePalette(
    app.stage, app.sessionId, app.catalog.generation, app.ui,
  ), samePalette);
  const palette = React.useMemo(() => mergePalette(isDark, overrides), [isDark, overrides]);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined' || !document.documentElement) return;
    document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
    document.documentElement.style.setProperty('--localdm-focus-ring', palette.brass);
  }, [isDark, palette.brass]);
  return <ThemeContext.Provider value={palette}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Palette {
  return useContext(ThemeContext);
}
