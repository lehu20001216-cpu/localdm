import { useEffect, useRef, useState } from 'react'
import { HoldButton } from './components/ui'
import type { PcSeat } from './pc-shell-contract'
import './styles/arrival.css'

export function seatImages(seats: readonly PcSeat[], failed = false): (string | undefined)[] {
  const framed = !failed && seats.length > 0 && seats.every(s => s.image && /^[0-9a-f]{64}$/.test(s.image))
  // 无真人头像时整本统一用名字底板（以后加动物头像时在此按序位提供）
  return seats.map(s => framed ? '/seat-image/' + s.image : undefined)
}

export function SeatArc({ seats, reducedMotion, active, onAdmin, stage, compact }: {
  seats: readonly PcSeat[]
  reducedMotion: boolean
  active: boolean
  stage?: boolean
  compact?: boolean
  onAdmin?: (seat: PcSeat, desired: boolean) => void | boolean | Promise<void | boolean>
}) {
  const signature = JSON.stringify(seats.map(s => [s.roleId, s.image]))
  const occupied = seats.filter(s => s.joined).length
  const full = !!seats.length && occupied === seats.length
  const last = useRef({ signature, full, active })
  const [lit, setLit] = useState(false)
  const [failed, setFailed] = useState('')
  const portraits = seatImages(seats, failed === signature)
  const rows = seats.length > 6 ? Math.ceil(seats.length / 6) : 1
  const perRow = Math.ceil(seats.length / rows)
  useEffect(() => {
    const previous = last.current
    last.current = { signature, full, active }
    if (!active || !previous.active || reducedMotion || previous.signature !== signature || previous.full ||
        !full || document.hidden) { setLit(false); return }
    setLit(true)
    // Fallback if the host suspends rendering before transitionend.
    const timer = window.setTimeout(() => setLit(false), 900)
    return () => window.clearTimeout(timer)
  }, [signature, full, reducedMotion, active])
  if (stage) {
    const n=seats.length
    // 原稿 367：正常宽窗用 600 × 330 半椭圆；窄窗收水平半径，超多席改可滚动。
    const rx=compact?400:600
    const many=n>(compact?7:10)
    return <div className={'arc'+(many?' many':'')} style={{top:600}} aria-label={'已入座 '+occupied+' 人，共 '+n+' 个座位'} role="group">
      {seats.map((s,i)=>{
        const a=n>1?Math.PI*(1-i/(n-1)):Math.PI/2
        const x=rx*Math.cos(a), y=-330*Math.sin(a)
        return <div key={s.roleId} className={'st0'+(s.joined?'':' no')+(s.admin?' ad':'')}
          role="group"
          style={many ? undefined : {left:x.toFixed(0)+'px',top:y.toFixed(0)+'px'}}
          data-state={s.joined?'lit':s.holding?'charging':'unlit'}
          aria-label={s.name+'，'+(s.joined?'已入座':s.holding?'正在按住':'等待入座')}>
          <div className="f">
            {portraits[i] ? <img alt="" src={portraits[i]} onError={()=>setFailed(signature)} />
              : <span aria-hidden="true">{Array.from(s.name)[0]}</span>}
          </div>
          <span className="seat-name" title={s.name}>{s.name}</span>
          {!s.joined ? <small>{s.holding?'正在按住':'空位'}</small>
            : s.admin ? <HoldButton key={s.deviceId??s.roleId} className="tx on"
              srSuffix={s.name} disabled={!active || !onAdmin}
              durationMs={900} size="sm" variant="outline" onHoldComplete={()=>onAdmin?.(s,false)}>
              {s.online?'管理员，按住撤销':'管理员 · 离线，按住撤销'}</HoldButton>
            : s.online && onAdmin ? <button type="button" className="tx" disabled={!active}
                onClick={()=>onAdmin(s,true)}>设为管理员<span className="sr-only">（{s.name}）</span></button>
            : <small>离线</small>}
        </div>
      })}
    </div>
  }
  return <div className={'arrival' + (rows > 1 ? ' multiline' : '') + (lit ? ' gleam' : '')}
    data-still={reducedMotion || !active} aria-label={'已入座 ' + occupied + ' 人，共 ' + seats.length + ' 个座位'} role={onAdmin ? "group" : "img"}>
    {Array.from({ length: rows }, (_, row) => {
      const first = row * perRow
      const group = seats.slice(first, first + perRow)
      const n = group.length
      const point = (i: number) => ({
        x: (i + .5) * 100 / n,
        y: n < 3 ? 0 : 1 - Math.pow(2 * i / (n - 1) - 1, 2),
      })
      return <div key={row} className="arrival-row" style={{gridTemplateColumns:'repeat(' + Math.max(1,n) + ', minmax(0, 1fr))'}}>
        <svg className="arrival-track" onTransitionEnd={event => {
          if (lit && row === 0 && event.target === event.currentTarget && event.propertyName === 'filter') setLit(false)
        }} aria-hidden="true" viewBox="0 0 100 1" preserveAspectRatio="none">
          {group.slice(0,-1).map((s, i) => {
            const a = point(i), b = point(i+1)
            const c = point(i+.5)
            return <path key={s.roleId} className={s.joined ? 'powered' : ''}
              vectorEffect="non-scaling-stroke" d={['M',a.x,a.y,'Q',c.x,2*c.y-(a.y+b.y)/2,b.x,b.y].join(' ')}/>
          })}
        </svg>
        {group.map((s, i) => <div key={s.roleId} data-state={s.joined ? 'lit' : s.holding ? 'charging' : 'unlit'}
          role="group"
          className="arrival-guest" style={{paddingTop:'calc(var(--rise) * ' + point(i).y + ')'}}
          aria-label={s.name + '，' + (s.joined ? '已入座' : s.holding ? '正在按住' : '等待入座')}>
          <div className="arrival-rim">
            {portraits[first+i] ? <img alt="" src={portraits[first+i]}
              onError={s.image ? () => setFailed(signature) : undefined}/> : <span title={s.name}>{s.name}</span>}
          </div>
          <div className="arrival-name" title={s.name}>{s.name}</div>
          {s.joined && onAdmin && (
            s.admin ? <HoldButton key={s.deviceId ?? s.roleId} className="arrival-admin is-admin"
              srSuffix={s.name} disabled={!active}
              durationMs={900} size="sm" variant="outline" onHoldComplete={() => onAdmin(s, false)}>
              {s.online ? '管理员 · 按住撤销' : '管理员 · 离线，按住撤销'}
            </HoldButton> : s.online ? (
              <button type="button" className="arrival-admin"
                onClick={() => onAdmin(s, true)}>设为管理员<span className="sr-only">（{s.name}）</span></button>
            ) : <span className="arrival-admin">离线</span>
          )}
        </div>)}
      </div>
    })}
    {seats.length > 0 && <div role="status" className="arrival-count">{full ? '人齐了' : occupied + ' 人已入座'}</div>}
  </div>
}
