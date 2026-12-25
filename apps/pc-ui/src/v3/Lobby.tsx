import { useState, type ReactNode } from 'react'
import { Hold, Icon, IconButton, Mark, Pop, Screen, TopBar } from './kit'
import { Peek } from './Settings'

/* 入座（p23、p56）和连接平板（p24）。二维码由外面给，这里只管摆。 */

export interface LobbySeat {
  id: string
  name: string
  /** 这个角色的画，没有就用名字撑着 */
  face: string | null
  /** 有人坐下、正按着头像还没坐稳、空着 */
  state: 'in' | 'holding' | 'empty'
  offline?: boolean
  admin?: boolean
}

const COUNT = '零一两三四五六七八九十'
const some = (n: number) => COUNT[n] ?? String(n)

/** 第一行说还差什么，第二行说不等也行 */
export function lobbyCue(seats: readonly LobbySeat[], needAdmin: boolean): { title: string; note?: string } {
  const gone = seats.filter(seat => seat.state !== 'in')
  if (needAdmin) return { title: '选一位管理员', note: '点座位上的「设为管理员」，开局后由这位控场' }
  if (!gone.length) return { title: '人齐了' }
  if (gone.length === seats.length) return { title: '等大家入座', note: '同一个 Wi-Fi，平板扫码就能进来' }
  return { title: `还差${some(gone.length)}位`, note: gone.length === 1 ? `${gone[0].name}可以开局后再入座` : '空着的可以开局后再入座' }
}

export function Lobby({ title, qr, code, onQr, seats, onAdmin, needAdmin, note, start, onShelf, onSettings, onWindow, children }: {
  title: string
  /** 平板服务没开就是 null */
  qr: ReactNode | null
  code: string | null
  /** 点二维码放大；服务没开时是把它打开 */
  onQr: () => void
  seats: readonly LobbySeat[]
  onAdmin?: (id: string, on: boolean) => void
  needAdmin: boolean
  /** 出错或还差什么条件，盖过平常的提示 */
  note?: { text: string; warn?: boolean }
  /** label 是第一环的名字 */
  start: { label: string; disabled?: boolean; onDone: () => void } | null
  onShelf: () => void
  onSettings: () => void
  onWindow: Parameters<typeof TopBar>[0]['onWindow']
  children?: ReactNode
}) {
  const cue = lobbyCue(seats, needAdmin)
  // 名字竖着放不下就改横排
  const long = seats.some(seat => [...seat.name].length > 6 || /[A-Za-z]{3}/.test(seat.name))
  return <Screen tone="dim" data-testid="v3-lobby">{() => <>
    <TopBar onWindow={onWindow} tools={<>
      <button type="button" className="tx" onClick={onShelf}>换一本</button>
      <button type="button" className="tx" onClick={onSettings}>设置</button></>}><b className="s ttl">{title}</b></TopBar>
    <main className="lob">
      <section className="scan"><h1>扫码<br />领自己的角色</h1>
        {qr ? <button type="button" className="qr" aria-label="放大二维码" onClick={onQr}>{qr}</button>
          : <button type="button" className="qr off" onClick={onQr}><Icon name="tablet" /><b>让平板连进来</b></button>}
        {qr && code && <p className="t2">或输入 <b className="num s">{code}</b></p>}</section>
      <ul className={long ? 'cards2' : 'strips'} aria-label="座位">{seats.map(seat => {
        const seated = seat.state === 'in'
        return <li key={seat.id} className={seated ? seat.offline ? 'in off' : 'in' : seat.state} aria-label={`${seat.name}，${seated ? seat.offline ? '断开了' : '已入座' : seat.state === 'holding' ? '正在入座' : '还空着'}`}>
          <div className="pic">{seat.face && (seated || long) ? <img src={seat.face} alt="" draggable={false} onError={event => { event.currentTarget.hidden = true }} /> : null}</div>
          <b className="s nm">{seat.name}</b>
          <div className="who">{!seated ? <span className="t3">{seat.state === 'holding' ? '正在入座' : '等人'}</span>
            : seat.admin ? <><Mark>管理员</Mark>{onAdmin && <Hold className="mini" label="按住撤下" aria-label={`按住撤下${seat.name}的管理员`} onDone={() => onAdmin(seat.id, false)} />}</>
              : seat.offline ? <span className="t3">断开了</span>
                : onAdmin && <button type="button" className={needAdmin ? 'bt' : 'tx'} aria-label={`把${seat.name}设为管理员`} onClick={() => onAdmin(seat.id, true)}>设为管理员</button>}</div>
        </li>
      })}</ul>
    </main>
    <div className="con lob1"><div className="g" role={note?.warn ? 'alert' : 'status'}>
      <b className="s">{note?.warn ? '先处理一下' : cue.title}</b><span className="t2">{note?.text ?? cue.note}</span></div>
      {start && <Hold hint="按住开始" label={start.label} disabled={start.disabled || needAdmin} onDone={start.onDone} />}</div>
    {children}
  </>}</Screen>
}

export interface PairAddress { url: string; kind: string; host: string; note?: string; recommended?: boolean }

/** p24。远处的人也能扫到的大码，右边只放连不上时用得着的。 */
export function PairSheet({ qr, code, copied, onCopy, joined, firewall, addresses, address, onAddress, error, pin, onPin, onDropPin, onClose }: {
  qr: ReactNode | null
  code: string | null
  copied: boolean
  onCopy: () => void
  joined?: { here: number; all: number }
  /** 只在挡住平板时给 */
  firewall?: { title: string; text: string; busy?: boolean; onAllow?: () => void; onSettings: () => void }
  addresses: readonly PairAddress[]
  address: string
  onAddress: (url: string, index: number) => void
  error?: string | null
  pin?: { code: string | null; left?: string | null; text?: string; locked?: boolean }
  onPin: () => void
  onDropPin: () => void
  onClose: () => void
}) {
  const [picking, setPicking] = useState(false)
  const now = addresses.find(item => item.url === address)
  return <Pop label="连接平板" modal className="dlg pair0" onClose={onClose}>
    <IconButton icon="x" label="关闭" className="shut" onClick={onClose} />
    <div className="qr">{qr ?? <p>没有找到能用的网络，先把电脑连上 Wi-Fi</p>}</div>
    <div className="rhs">
      {picking ? <><h2>平板连的是哪个网络</h2>
        <div className="nets" role="radiogroup" aria-label="本机地址">{addresses.map((item, k) => <button key={item.url} type="button" role="radio" aria-checked={item.url === address} onClick={() => onAddress(item.url, k)}>
          <b>{item.kind}{item.recommended && <Mark>推荐</Mark>}</b><span className="t2 num">{item.host}</span>{item.note && <small className="t3">{item.note}</small>}</button>)}</div>
        {error && <p className="bad" role="alert">{error}</p>}
        <span className="g" /><button type="button" className="bt" onClick={() => setPicking(false)}>就用这个</button></>
      : <><p className="t2">{code ? '房间码' : '扫这个码'}</p>
        {code && <b className="s num code0" data-testid="pairing-room-code">{code}</b>}
        <p className="t2">平板和这台电脑连同一个 Wi-Fi</p>
        {joined && joined.all > 0 && <p className="t2" data-testid="pairing-count">{joined.here >= joined.all ? '人都到了' : `已经连上 ${joined.here} 位，共 ${joined.all} 位`}</p>}
        <span className="g" />
        {firewall && <div className="fw1" role="alert"><b>{firewall.title}</b><p className="t2">{firewall.text}</p><div className="r">
          {firewall.onAllow && <button type="button" className="bt" disabled={firewall.busy} aria-busy={firewall.busy || undefined} onClick={firewall.onAllow}>一键放行</button>}
          <button type="button" className="tx" onClick={firewall.onSettings}>更多办法</button></div></div>}
        <div className="row"><b>地址</b><span className="g" /><span className="num t2">{now?.host ?? address}</span>
          <button type="button" className="tx" onClick={onCopy}>{copied ? '已复制' : '复制'}</button>
          {addresses.length > 1 && <button type="button" className="tx" onClick={() => setPicking(true)}>换</button>}</div>
        {pin && <div className="row"><b>管理员接管码</b><span className="g" />{pin.code
          ? <>{pin.left && <span className="t3 num">{pin.left}</span>}<Peek text={pin.code} label="按住看" testId="pairing-takeover-pin" /><button type="button" className="tx" onClick={onDropPin}>作废</button></>
          : <>{pin.locked && <span className="t2">{pin.text}</span>}<button type="button" className="tx" disabled={pin.locked} onClick={onPin}>生成</button></>}</div>}
      </>}
    </div>
  </Pop>
}

/** 还没选剧本就进了主持页 */
export const NoBook = ({ onShelf, onSettings, onWindow, busy }: { onShelf: () => void; onSettings: () => void; onWindow: Parameters<typeof TopBar>[0]['onWindow']; busy?: boolean }) =>
  <Screen tone="dim" data-testid="v3-empty">{() => <><TopBar onWindow={onWindow} tools={<button type="button" className="tx" onClick={onSettings}>设置</button>} />
    <main className="none0"><h1>今晚玩哪本</h1><button type="button" className="bt" disabled={busy} onClick={onShelf}>去挑一本</button></main></>}</Screen>
