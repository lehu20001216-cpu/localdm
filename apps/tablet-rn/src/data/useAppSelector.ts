import { useCallback, useContext, useRef, useSyncExternalStore } from 'react';
import type { AppState } from './appState';
import { useAppState } from './AppStateContext';
import { AppStateInstanceContext } from './AppStateInstanceContext';

/**
 * 细粒度状态订阅钩子：仅在 selector 返回值发生变化时触发当前组件重渲染。
 * 当处于仅 mock 了 useAppState 的单元测试环境时自动回退到 useAppState。
 */
export function useAppSelector<T>(
  selector: (state: AppState) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const staticState = useContext(AppStateInstanceContext);

  const selectorRef = useRef(selector);
  selectorRef.current = selector;
  const isEqualRef = useRef(isEqual);
  isEqualRef.current = isEqual;
  const cachedRef = useRef<{ hasValue: boolean; value: T; state: AppState | null }>({
    hasValue: false,
    value: undefined as T,
    state: null,
  });

  const subscribe = useCallback(
    (onStoreChange: () => void) => (staticState ? staticState.subscribe(onStoreChange) : () => {}),
    [staticState],
  );

  const getSnapshot = useCallback(() => {
    if (!staticState) return undefined as T;
    const next = selectorRef.current(staticState);
    if (
      cachedRef.current.hasValue &&
      cachedRef.current.state === staticState &&
      isEqualRef.current(cachedRef.current.value, next)
    ) {
      return cachedRef.current.value;
    }
    cachedRef.current = { hasValue: true, value: next, state: staticState };
    return next;
  }, [staticState]);

  const selected = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (!staticState) {
    // 测试环境仅 mock useAppState 且未挂 AppStateProvider 时走兜底路径（单次渲染生命周期内固定）。
    // eslint-disable-next-line react-hooks/rules-of-hooks
    return selector(useAppState());
  }
  return selected;
}

export function useAppStateRef(): AppState {
  const staticState = useContext(AppStateInstanceContext);
  if (!staticState) {
    // 测试环境仅 mock useAppState 且未挂 AppStateProvider 时走兜底路径（单次渲染生命周期内固定）。
    // eslint-disable-next-line react-hooks/rules-of-hooks
    return useAppState();
  }
  return staticState;
}
