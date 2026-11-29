import React, { createContext, useContext } from 'react';
import { useColorScheme } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { DAY_PALETTE, NIGHT_PALETTE, type Palette } from './tokens';

const ThemeContext = createContext<Palette>(NIGHT_PALETTE);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const app = useAppState();
  const sys = useColorScheme();
  const isDark =
    app.themePref === 'dark'
      ? true
      : app.themePref === 'light'
        ? false
        : sys !== 'light';
  const palette = isDark ? NIGHT_PALETTE : DAY_PALETTE;
  return <ThemeContext.Provider value={palette}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Palette {
  return useContext(ThemeContext);
}
