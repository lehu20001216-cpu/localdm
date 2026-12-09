import React, { createContext, useContext } from 'react';
import { useColorScheme } from 'react-native';
import { useAppSelector } from '../data/useAppSelector';
import { DAY_PALETTE, NIGHT_PALETTE, type Palette } from './tokens';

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
  const palette = isDark ? NIGHT_PALETTE : DAY_PALETTE;
  return <ThemeContext.Provider value={palette}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Palette {
  return useContext(ThemeContext);
}
