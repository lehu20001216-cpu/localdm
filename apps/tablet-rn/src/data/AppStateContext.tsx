import React, { createContext, useCallback, useContext, useMemo, useRef, useSyncExternalStore } from 'react';
import { AppState } from './appState';
import { AppStateInstanceContext } from './AppStateInstanceContext';

interface AppStateContextValue {
  state: AppState;
  version: number;
}

const AppStateContext = createContext<AppStateContextValue | null>(null);

export function AppStateProvider({
  state,
  children,
}: {
  state: AppState;
  children: React.ReactNode;
}) {
  const notesVersionRef = useRef(0);

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const unsubState = state.subscribe(onStoreChange);
      const unsubNotes = state.readerNotes.subscribe(() => {
        notesVersionRef.current += 1;
        onStoreChange();
      });
      return () => {
        unsubState();
        unsubNotes();
      };
    },
    [state],
  );

  const getSnapshot = useCallback(
    () => `${state.version}:${notesVersionRef.current}`,
    [state],
  );

  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const value = useMemo<AppStateContextValue>(
    () => ({ state, version: state.version + notesVersionRef.current }),
    // snapshot 包含 state.version 与 notesVersion，保证每次状态变更都派发新引用
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, snapshot],
  );

  return (
    <AppStateInstanceContext.Provider value={state}>
      <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>
    </AppStateInstanceContext.Provider>
  );
}

export function useAppState(): AppState {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error('useAppState must be used within AppStateProvider');
  }
  return ctx.state;
}
