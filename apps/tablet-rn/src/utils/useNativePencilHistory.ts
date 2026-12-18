import { useCallback, useEffect, useState } from 'react';
import { PencilKitBridge, type PencilKitHistoryState } from '../data/nativeBridge';

const EMPTY_HISTORY: PencilKitHistoryState = { canUndo: false, canRedo: false };

/**
 * 订阅原生 PencilKit 当前页撤销/重做栈状态，保证普通页与全屏页按钮亮灭状态完全一致。
 */
export function useNativePencilHistory(
  enabled: boolean,
  sessionKey: string,
  roleId: string,
  pageKey: string,
): { history: PencilKitHistoryState; refresh: () => void } {
  const [history, setHistory] = useState<PencilKitHistoryState>(EMPTY_HISTORY);

  const refresh = useCallback(() => {
    if (!enabled || !pageKey || typeof PencilKitBridge?.getHistoryState !== 'function') {
      setHistory(EMPTY_HISTORY);
      return;
    }
    let active = true;
    void PencilKitBridge.getHistoryState(sessionKey, roleId, pageKey).then(next => {
      if (!active || !next) return;
      setHistory(prev =>
        prev.canUndo === next.canUndo && prev.canRedo === next.canRedo
          ? prev
          : { canUndo: Boolean(next.canUndo), canRedo: Boolean(next.canRedo) },
      );
    });
    return () => {
      active = false;
    };
  }, [enabled, sessionKey, roleId, pageKey]);

  useEffect(() => {
    if (!enabled || !pageKey) {
      setHistory(EMPTY_HISTORY);
      return;
    }
    let alive = true;
    if (typeof PencilKitBridge?.getHistoryState === 'function') {
      void PencilKitBridge.getHistoryState(sessionKey, roleId, pageKey).then(next => {
        if (!alive || !next) return;
        setHistory({ canUndo: Boolean(next.canUndo), canRedo: Boolean(next.canRedo) });
      });
    }
    const unsub =
      typeof PencilKitBridge?.addHistoryListener === 'function'
        ? PencilKitBridge.addHistoryListener(event => {
            if (!alive) return;
            if (event.sessionKey === sessionKey && event.roleId === roleId && event.pageKey === pageKey) {
              setHistory({ canUndo: Boolean(event.canUndo), canRedo: Boolean(event.canRedo) });
            }
          })
        : () => {};
    return () => {
      alive = false;
      unsub();
    };
  }, [enabled, sessionKey, roleId, pageKey]);

  return { history, refresh };
}
