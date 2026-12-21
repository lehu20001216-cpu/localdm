import React, { createContext, useContext, useEffect } from 'react';
import { Platform, useColorScheme } from 'react-native';
import type { Stage, TableUi } from '../data/models';
import { useAppSelector } from '../data/useAppSelector';
import { DAY_PALETTE, NIGHT_PALETTE, type Palette } from './tokens';
import type { PalettePair } from '../../../../design/tokens/runtimePalette';

/** 第三版固定配色（INVARIANTS V5）：不再按原画动态取色，始终返回固定 .dim/.lit 语义色板。 */
export function mergePalette(isDark: boolean, _overrides?: PalettePair): Palette {
  void _overrides;
  return isDark ? NIGHT_PALETTE : DAY_PALETTE;
}

/** 第三版停用按剧本动态配色覆盖（V5），保留导出签名以兼容既有调用方。 */
export function currentTablePalette(
  _stage: Stage, _session: string | null, _generation: number, _ui?: TableUi,
): PalettePair | undefined {
  void _stage;
  void _session;
  void _generation;
  void _ui;
  return undefined;
}

const ThemeContext = createContext<Palette>(NIGHT_PALETTE);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const themePref = useAppSelector((app) => app.themePref);
  const stage = useAppSelector((app) => app.stage);
  const sys = useColorScheme();
  // 第三版底线 V5：开局前默认亮灯，开局后默认熄灯；若用户手动指定深/浅色则遵从设置。
  const isDark =
    themePref === 'dark'
      ? true
      : themePref === 'light'
        ? false
        : stage === 'inGame'
          ? true
          : sys === 'dark';
  const palette = React.useMemo(() => mergePalette(isDark), [isDark]);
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
