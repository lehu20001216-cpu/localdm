import logoUrl from './assets/paletale.ico?url'
import { V2Icon } from './components/V2Icon'
import type { PcActionRequest } from './pc-shell-contract'
import './styles/v2-boot.css'

type BootProps = {
  error?: string | null
  onRetry?: () => void
  keyboardOpen?: boolean
  run?: (request: PcActionRequest) => Promise<boolean>
}

// The early load-error branch cannot rely on the ProductionApp chunk, the host bridge or a snapshot.
export function ProductionBoot({ error, onRetry, keyboardOpen, run }: BootProps) {
  return (
    <div className="v2-boot" data-keyboard-open={keyboardOpen ? 'true' : undefined}>
      <div className="bd" aria-hidden="true" />
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Desktop window drag titlebar region */}
      <header className="top" onMouseDown={event => {
        if (event.button !== 0 || event.detail > 1 || (event.target as Element).closest('button')) return
        void run?.({ command: 'window.drag', payload: {} })
      }} onDoubleClick={event => {
        if (!(event.target as Element).closest('button')) void run?.({ command: 'window.maximize', payload: {} })
      }}>
        <span className="nav">{error ? '绘合 Paletale' : ''}</span>
        <span className="g" />
        {run && <span className="win">
          <button type="button" aria-label="最小化" onClick={() => void run({ command: 'window.minimize', payload: {} })}><V2Icon name="min" /></button>
          <button type="button" aria-label="最大化或还原" onClick={() => void run({ command: 'window.maximize', payload: {} })}><V2Icon name="max" /></button>
          <button type="button" aria-label="关闭" onClick={() => void run({ command: 'window.close', payload: {} })}><V2Icon name="x" /></button>
        </span>}
      </header>
      {error ? (
        <div className="bt0 no" role="alert">
          <h1>无法启动 PC 界面</h1>
          <p>{error}</p>
          <p>请确认 Microsoft Edge WebView2 Evergreen Runtime 已安装，并重新安装或构建 PC 前端资源。不会回退到模拟界面。</p>
          <p>需要恢复旧版界面时，关闭本窗口并用 <code>LocalDm.exe --legacy-wpf</code> 重新启动。</p>
          {onRetry && <button className="tx on" type="button" onClick={onRetry}>重新连接</button>}
        </div>
      ) : (
        <div className="bt0" role="status">
          <div className="lg0"><img src={logoUrl} alt="" /></div>
          <h1>正在连接宿主服务</h1>
        </div>
      )}
    </div>
  )
}
