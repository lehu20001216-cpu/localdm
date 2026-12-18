import { useCallback, useEffect, useRef, useState } from 'react';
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
  const mountedRef = useRef(true);
  const reqSeqRef = useRef(0);
  const paramsRef = useRef({ enabled, sessionKey, roleId, pageKey });
  paramsRef.current = { enabled, sessionKey, roleId, pageKey };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      reqSeqRef.current += 1;
    };
  }, []);

  const refresh = useCallback(() => {
    if (!mountedRef.current) return;
    const seq = ++reqSeqRef.current;
    const {
      enabled: curEnabled,
      sessionKey: curSessionKey,
      roleId: curRoleId,
      pageKey: curPageKey,
    } = paramsRef.current;
    if (!curEnabled || !curPageKey || typeof PencilKitBridge?.getHistoryState !== 'function') {
      setHistory(EMPTY_HISTORY);
      return;
    }
    void PencilKitBridge.getHistoryState(curSessionKey, curRoleId, curPageKey).then(next => {
      if (!mountedRef.current || seq !== reqSeqRef.current || !next) return;
      const canUndo = Boolean(next.canUndo);
      const canRedo = Boolean(next.canRedo);
      setHistory(prev =>
        prev.canUndo === canUndo && prev.canRedo === canRedo
          ? prev
          : { canUndo, canRedo },
      );
    });
  }, []);

  useEffect(() => {
    const seq = ++reqSeqRef.current;
    setHistory(EMPTY_HISTORY);
    if (!enabled || !pageKey) {
      return;
    }
    if (typeof PencilKitBridge?.getHistoryState === 'function') {
      void PencilKitBridge.getHistoryState(sessionKey, roleId, pageKey).then(next => {
        if (!mountedRef.current || seq !== reqSeqRef.current || !next) return;
        setHistory({ canUndo: Boolean(next.canUndo), canRedo: Boolean(next.canRedo) });
      });
    }
    const unsub =
      typeof PencilKitBridge?.addHistoryListener === 'function'
        ? PencilKitBridge.addHistoryListener(event => {
            if (!mountedRef.current) return;
            if (event.sessionKey === sessionKey && event.roleId === roleId && event.pageKey === pageKey) {
              reqSeqRef.current += 1;
              setHistory({ canUndo: Boolean(event.canUndo), canRedo: Boolean(event.canRedo) });
            }
          })
        : () => {};
    return () => {
      reqSeqRef.current += 1;
      unsub();
    };
  }, [enabled, sessionKey, roleId, pageKey]);

  return { history, refresh };
}
