import React, { createContext, useContext, useEffect } from 'react';
import { Platform, useColorScheme } from 'react-native';
import { useAppSelector } from '../data/useAppSelector';
import { DAY_PALETTE, NIGHT_PALETTE, type Palette } from './tokens';

const ThemeContext = createContext<Palette>(NIGHT_PALETTE);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const themePref = useAppSelector((app) => app.themePref);
  // 开局前亮灯，选角起熄灯；只有手动选了「日」或「跟随系统」才例外
  const lit = useAppSelector((app) => ['connect', 'lobby', 'waitingStory', 'opened'].includes(app.stage));
  const sys = useColorScheme();
  const isDark = themePref === 'light' ? false : themePref === 'system' ? sys !== 'light' : !lit;
  const palette = isDark ? NIGHT_PALETTE : DAY_PALETTE;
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
