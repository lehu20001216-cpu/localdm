import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import type { PcActionRequest, PcPrivateClueOption, PcSeat, PcShellSnapshot } from '../pc-shell-contract'
import { seatImages } from '../SeatArc'
import { V2Icon } from './V2Icon'

// 第二版原稿 403–405；只在操作者明确打开私发层、当前回合准许时加载非专属卡图。
// 拖板不暴露角色或卡号；不能凭外部文本、旧轮次或另一局的拖拽触发发送。
export function PrivateClueCards({ session, seats, compact, run, onClose }: {
  session: PcShellSnapshot['session']
  seats: readonly PcSeat[]
  compact: boolean
  run: (request: PcActionRequest) => Promise<boolean>
  onClose: () => void
}) {
  const cards=session.privateClueCards ?? []
  const receipts=session.privateClueReceipts ?? []
  const roleIds=session.roleIds ?? []
  const groups=Array.from(new Set(cards.map(c=>c.groupName)))
  const [groupChoice,setGroup]=useState<string>()
  const [cardChoice,setCard]=useState('')
  const [roleChoice,setRole]=useState('')
  const [over,setOver]=useState('')
  const [bad,setBad]=useState(new Set<string>())
  const [sending,setSending]=useState(false)
  const [sendError,setSendError]=useState('')
  const groupRef=useRef<HTMLElement>(null)
  const dispatching=useRef(false)
  const drag=useRef<{token:string;card:string;session:string|null;revision:number}|null>(null)
  const dragType='application/x-localdm-clue'
  const group=groupChoice!==undefined && groups.includes(groupChoice)?groupChoice:groups[0]
  const items=cards.filter(c=>c.groupName===group)
  const pickedCard=items.find(c=>c.cardId===cardChoice)
  const effectiveCard=pickedCard ?? items[0]
  const locked=effectiveCard?.recipientRoleId
  const target=locked || (roleIds.includes(roleChoice)?roleChoice:roleIds[0]) || ''
  const photos=seatImages(seats,seats.some(s=>s.image && bad.has(s.image)))
  const seat=(roleId:string)=>seats.find(s=>s.roleId===roleId)
  const label=(roleId:string)=>seat(roleId)?.name||roleId
  const permitted=session.state==='Playing'||session.state==='Paused'||session.state==='Revealed'
  const ratio=(c:PcPrivateClueOption)=>c.ratio&&c.ratio>.2&&c.ratio<4?c.ratio:.71
  const W=items.reduce((s,c)=>s+ratio(c)*290,0)
  const m=(items.length-1)/2
  const ov=Math.min(-14,-(W-(compact?860:1380))/Math.max(1,items.length-1)/2)
  const overflow=items.length>12 || items.some(c=>ratio(c)*290+2*ov<42)
  const allow=(c:PcPrivateClueOption|undefined,role:string)=>!!c && permitted && !sending && roleIds.includes(role) &&
    (!c.recipientRoleId||c.recipientRoleId===role)
  const src=(c?:PcPrivateClueOption)=>c && !c.recipientRoleId && c.imageUrl &&
    /^\/card-image\/[a-f0-9]{64}$/.test(c.imageUrl) && !bad.has(c.imageUrl) ? c.imageUrl : undefined
  const fail=(key:string)=>setBad(prev=>new Set(prev).add(key))
  function clearDrag(){drag.current=null;setOver('')}
  function dragged(role:string){
    const item=drag.current
    if(!item||item.session!==session.sessionId||item.revision!==session.revision)return
    const candidate=items.find(c=>c.cardId===item.card)
    return allow(candidate,role)?candidate:undefined
  }
  async function submit(c:PcPrivateClueOption|undefined,roleId:string){
    if(!c||!allow(c,roleId)||dispatching.current)return
    dispatching.current=true
    setSending(true)
    setSendError('')
    try{
      const ok=await run({command:'session.send-private-clue',payload:{cardId:c.cardId,roleId}})
      if(!ok)setSendError('私发失败，请稍后重试。')
    }catch{
      setSendError('私发失败，请稍后重试。')
    }finally{dispatching.current=false;setSending(false)}
  }
  useLayoutEffect(()=>{
    const nav=groupRef.current
    const button=nav?.querySelector<HTMLButtonElement>('button.on')
    if(nav&&button)nav.scrollLeft=button.offsetLeft-nav.clientWidth/2+button.offsetWidth/2
  },[group])
  return <section data-live-scene="send" data-testid="private-clue-section" aria-label="私发线索卡">
    <div className="dim" onClick={onClose} aria-hidden="true" />
    <button type="button" className="ib back" aria-label="关闭私发线索" onClick={onClose}><V2Icon name="x" /></button>
    <nav className="grp" id="grp" aria-label="线索分组" ref={groupRef}>
      {groups.map(g=><button key={g} type="button" className={g===group?'on':''} aria-pressed={g===group}
        onClick={()=>{clearDrag();setSendError('');setGroup(g);setCard('')}}>{g||'线索'}</button>)}
    </nav>
    <div className={'fan'+(pickedCard?' has':'')+(overflow?' many':'')} style={{'--ov':(overflow?-14:ov).toFixed(0)+'px'} as CSSProperties}>
      {!items.length && <p>本环暂无可私发线索</p>}
      {items.map((c,k)=>{
        const image=src(c)
        return <button type="button" key={c.cardId} className={'cd'+(c===pickedCard?' on':'')}
          style={{'--d':overflow?0:k-m,'--n':k,'--r':ratio(c)} as CSSProperties}
          aria-pressed={c===pickedCard} aria-label={c.groupName+'第'+(k+1)+'张，'+c.label} title={c.label}
          onClick={()=>{clearDrag();setSendError('');setCard(c.cardId)}}
          draggable={permitted&&!sending}
          onDragStart={e=>{
            if(!permitted||sending){e.preventDefault();return}
            const token=crypto.getRandomValues(new Uint32Array(2)).join('-')
            drag.current={token,card:c.cardId,session:session.sessionId,revision:session.revision}
            e.dataTransfer.effectAllowed='copy'
            e.dataTransfer.setData(dragType,token)
            setCard(c.cardId)
          }} onDragEnd={clearDrag}>
          {image?<img draggable={false} src={image} alt="" onError={()=>fail(image)}/>
            :<span className="no-face">{c.recipientRoleId?'专属 · '+label(c.recipientRoleId):c.label}</span>}
        </button>
      })}
    </div>
    {locked && <p className="own" role="status">仅可私发给{label(locked)}</p>}
    <div className={'to'+(effectiveCard?' ready':'')} role="group" aria-label="拖至席位直接私发，点按只选中">
      {roleIds.map(role=>{
        const person=seat(role)
        const picture=person?photos[seats.indexOf(person)]:undefined
        return <button type="button" key={role} className={'rc'+(role===target||over===role?' hot':'')}
          disabled={!allow(effectiveCard,role)} aria-label={'私发目标：'+label(role)} aria-pressed={role===target}
          onClick={()=>{setSendError('');setRole(role)}}
          onDragOver={e=>{if(!dragged(role))return;e.preventDefault();e.dataTransfer.dropEffect='copy';setOver(role)}}
          onDragLeave={()=>setOver(current=>current===role?'':current)}
          onDrop={e=>{
            e.preventDefault()
            const transfer=drag.current?.token===e.dataTransfer.getData(dragType)?dragged(role):undefined
            clearDrag()
            if(transfer){setRole(role);void submit(transfer,role)}
          }}>
          <div className="f">
            {picture?<img draggable={false} alt="" src={picture} onError={()=>fail(person?.image??'')}/>:<span aria-hidden="true">{Array.from(label(role))[0]}</span>}
            <div className="mini">
              {receipts.filter(r=>r.roleId===role).slice(-3).map((r,k)=>{
                const tiny=src(cards.find(c=>c.cardId===r.cardId))
                return tiny?<img draggable={false} key={k} alt="" src={tiny} onError={()=>fail(tiny)}/>:<span key={k}>已发</span>
              })}
            </div>
          </div>
          {label(role)}
        </button>
      })}
    </div>
    <div className="send-foot cap">
      {cards.length>0 && roleIds.length>0 && <details>
        <summary>改选</summary>
        <div className="pick-alt">
          <select aria-label="选择私发线索卡" value={effectiveCard?.cardId??''} onChange={e=>{
            const picked=cards.find(c=>c.cardId===e.target.value)
            if(picked){clearDrag();setSendError('');setGroup(picked.groupName);setCard(picked.cardId)}
          }}>
            {cards.map(c=><option key={c.cardId} value={c.cardId}>{c.groupName} · {c.label}{c.recipientRoleId?' · 专属:'+label(c.recipientRoleId):''}</option>)}
          </select>
          <select aria-label="选择私发目标角色" value={target} disabled={!!locked} onChange={e=>{setSendError('');setRole(e.target.value)}}>
            {roleIds.map(role=><option key={role} value={role}>{label(role)}</option>)}
          </select>
        </div>
      </details>}
      {receipts.length>0 && <details>
        <summary>已发 {receipts.length} 条</summary>
        <div className="pick-alt" role="list" aria-label="已私发记录" data-testid="private-clue-receipts">
          {receipts.map((r,i)=><div key={i} role="listitem">{label(r.roleId)} · {r.label} · 已私发</div>)}
        </div>
      </details>}
      {sendError && <span role="alert" className="send-error">{sendError}</span>}
      {effectiveCard && <button type="button" className="tx on" data-testid="ctrl-send-private-clue"
        onClick={()=>void submit(effectiveCard,target)} disabled={!allow(effectiveCard,target)}>{sending?'私发中…':'私发线索'}</button>}
    </div>
  </section>
}
