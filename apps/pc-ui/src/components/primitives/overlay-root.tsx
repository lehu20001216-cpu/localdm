import * as React from 'react'

/**
 * 弹层（Dialog / Sheet / 悬停预览 / 灯箱）默认 Portal 到 document.body，
 * 会跑出 `[data-testid="production-app"]` 这棵 app 树。设计稿里这些面板是舞台内的
 * 一层（`div.dimmed>div.dlg.glass`、`aside.drawer.glass`），所以这里提供一个宿主节点：
 * app 外壳挂载后把自身节点注入，弹层就落在 app 树内，结构、层级与设计稿一致。
 * 没有 Provider 时回落到 document.body（单测、预览页照常工作）。
 */
const OverlayRootContext = React.createContext<HTMLElement | null>(null)

export function OverlayRootProvider({ value, children }: { value: HTMLElement | null; children: React.ReactNode }) {
  return <OverlayRootContext.Provider value={value}>{children}</OverlayRootContext.Provider>
}

export function useOverlayRoot(): HTMLElement | null {
  return React.useContext(OverlayRootContext)
}

export function overlayContainer(root: HTMLElement | null): HTMLElement | undefined {
  if (root) return root
  return typeof document === 'undefined' ? undefined : document.body
}
