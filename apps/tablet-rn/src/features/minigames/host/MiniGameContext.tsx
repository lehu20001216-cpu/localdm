import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { GameId } from '../types';
import { CrashCircuitBreaker } from './MiniGameErrorBoundary';

export interface MiniGameContextValue {
  isOpen: boolean;
  activeGameId: GameId | null;
  breaker: CrashCircuitBreaker;
  trippedVersion: number;
  openMinigames: (initialGameId?: GameId | null) => void;
  closeMinigames: () => void;
  selectGame: (gameId: GameId) => void;
  backToLobby: () => void;
  isGameTripped: (gameId: GameId) => boolean;
  notifyBreakerUpdated: () => void;
}

const MiniGameContext = createContext<MiniGameContextValue | null>(null);

export function MiniGameProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeGameId, setActiveGameId] = useState<GameId | null>(null);
  const [trippedVersion, setTrippedVersion] = useState(0);
  const breakerRef = useRef<CrashCircuitBreaker | null>(null);
  if (!breakerRef.current) {
    breakerRef.current = new CrashCircuitBreaker();
  }
  const breaker = breakerRef.current;

  const openMinigames = useCallback((initialGameId?: GameId | null) => {
    if (initialGameId && !breaker.isTripped(initialGameId)) {
      setActiveGameId(initialGameId);
    }
    setIsOpen(true);
  }, [breaker]);

  const closeMinigames = useCallback(() => {
    setIsOpen(false);
    setActiveGameId(null);
  }, []);

  const selectGame = useCallback((gameId: GameId) => {
    if (breaker.isTripped(gameId)) return;
    setActiveGameId(gameId);
  }, [breaker]);

  const backToLobby = useCallback(() => {
    setActiveGameId(null);
  }, []);

  const isGameTripped = useCallback((gameId: GameId) => breaker.isTripped(gameId), [breaker]);

  const notifyBreakerUpdated = useCallback(() => {
    setTrippedVersion((v) => v + 1);
  }, []);

  const value = useMemo<MiniGameContextValue>(
    () => ({
      isOpen,
      activeGameId,
      breaker,
      trippedVersion,
      openMinigames,
      closeMinigames,
      selectGame,
      backToLobby,
      isGameTripped,
      notifyBreakerUpdated,
    }),
    [
      isOpen,
      activeGameId,
      breaker,
      trippedVersion,
      openMinigames,
      closeMinigames,
      selectGame,
      backToLobby,
      isGameTripped,
      notifyBreakerUpdated,
    ],
  );

  return <MiniGameContext.Provider value={value}>{children}</MiniGameContext.Provider>;
}

export function useMiniGames(): MiniGameContextValue {
  const ctx = useContext(MiniGameContext);
  if (!ctx) {
    throw new Error('useMiniGames must be used within MiniGameProvider');
  }
  return ctx;
}

export function useOptionalMiniGames(): MiniGameContextValue | null {
  return useContext(MiniGameContext);
}
