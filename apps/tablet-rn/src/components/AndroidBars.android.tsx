import React from 'react';
import { StatusBar } from 'react-native';

function getNavigationBar(): React.ComponentType<{ hidden?: boolean; style?: 'auto' | 'inverted' | 'light' | 'dark' }> | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-navigation-bar');
    return mod?.NavigationBar ?? null;
  } catch {
    return null;
  }
}

export function AndroidBars() {
  const NavigationBar = getNavigationBar();
  return (
    <>
      {StatusBar ? (
        <StatusBar hidden barStyle="light-content" />
      ) : null}
      {NavigationBar ? <NavigationBar hidden style="auto" /> : null}
    </>
  );
}
