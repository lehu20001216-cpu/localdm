import type { CSSProperties } from 'react'
import type { PcAction, PcPhase } from '../pc-shell-contract'

// 第二版原稿 245：声波条和过顶幅度序列，输入使用真实播报/听写状态。
export function Spectrum({ seed, n }: { seed: number; n: number }) {
  return Array.from({ length:n }, (_,k) => {
    const e = Math.sin(Math.PI*(k+.6)/(n+.2))
    const amp = Math.round(8+86*e*Math.abs(Math.sin(k*seed*.37+seed)*.75+.25*Math.cos(k*1.7)))
    return <i key={k} style={{'--k':(k*seed)%13, '--a':amp} as CSSProperties}/>
  })
}

export function HostDial({ phases, advanceAction: primaryAction, blocked, checkpointGateBlocked = false, onAdvance }: {
  phases: readonly PcPhase[]; advanceAction?: PcAction; blocked: boolean; checkpointGateBlocked?: boolean; onAdvance: () => void
}) {
  // 原稿 391 提供环形外观。PC 原有命令为单击确认，平板主按钮的按住判定不能搬到这里。
  const isGateOverride = checkpointGateBlocked && !blocked && primaryAction?.command === 'session.advance'
  const enabled = isGateOverride || (!blocked && !!primaryAction?.enabled && primaryAction.command === 'session.advance')
  const totalPhases = Math.max(1, phases.length)
  const gapRad = .053
  const accessibleLabel = primaryAction?.label
    ? (primaryAction.label.includes('推进') ? primaryAction.label : `推进，${primaryAction.label}`)
    : '推进，进入下一环'
  return (
        <button
          type="button"
          className={'dial' + (isGateOverride ? ' is-gate-blocked' : '')}
          data-testid="flow-cta"
          data-checkpoint-blocked={isGateOverride ? 'true' : undefined}
          aria-label={isGateOverride ? '强行推进，必要推理节点未达标，点击确认' : accessibleLabel}
          disabled={!enabled}
          onClick={onAdvance}
        >
          <svg viewBox="0 0 148 148" aria-hidden="true">
            {phases.map((p, k) => {
              const a = (k / totalPhases) * 2 * Math.PI + gapRad
              const b = ((k + 1) / totalPhases) * 2 * Math.PI - gapRad
              const pt = (v: number) => `${(74 + 68 * Math.cos(v))} ${(74 + 68 * Math.sin(v))}`
              const cls = p.isPast ? 'p' : p.isCurrent ? 'n' : ''
              return <path key={p.number} className={cls} d={`M${pt(a)}A68 68 0 0 1 ${pt(b)}`} />
            })}
            <circle cx="74" cy="74" r="56" pathLength={1} />
          </svg>
          <span className="cta">{isGateOverride ? '强行推进' : '推进'}</span>
        </button>
  )
}
