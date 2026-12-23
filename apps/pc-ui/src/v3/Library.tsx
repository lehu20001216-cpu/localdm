import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import logo from '../assets/ui-app-logo.webp'
import { Icon, IconButton, Mark, Screen, Seg, TopBar } from './kit'

type OnWindow = Parameters<typeof TopBar>[0]['onWindow']
export interface Book {
  id: string
  title: string
  players: number
  /** 真封面；没有或读不出来就用底色加竖排书名 */
  cover: string | null
  /** 没有封面时的底色，#rrggbb */
  tone?: string | null
  about?: string
  /** 玩到一半的停在哪一环 */
  stopped?: string
  /** 还不能开局时差什么 */
  missing?: string
  /** 正在导入，0 到 100 */
  progress?: number
}
export interface BookAction { label: string; onPress: () => void; busy?: boolean }

const TONES = ['#6e2c1c', '#3f3a68', '#7c2f58', '#2c4258', '#3c4a2c', '#5a3a22']
const toneOf = (book: Book) => book.tone && /^#[0-9a-f]{6}$/i.test(book.tone) ? book.tone
  : TONES[[...book.title].reduce((sum, char) => sum + char.codePointAt(0)!, 0) % TONES.length]

export function Cover({ book, width, height }: { book: Book; width: number; height: number }) {
  const [broken, setBroken] = useState<string | null>(null)
  if (book.cover && broken !== book.cover) return <img src={book.cover} alt="" draggable={false} onError={() => setBroken(book.cover)} />
  const size = Math.max(width * 0.075, Math.min(width * 0.15, (height - width * 0.2) / [...book.title].length / 1.1))
  return <span className="ty" style={{ background: toneOf(book), fontSize: size, padding: width * 0.1 }}><span>{book.title}</span></span>
}

/** 亮灯页面共用的顶栏：剧本、设置，或一个返回。 */
export function PageTop({ page, onPage, onHost, back, onTablets, onLight, onWindow }: {
  page?: 'library' | 'settings'
  onPage: (page: 'library' | 'settings') => void
  /** 有一局开着才给，一下回主持台 */
  onHost?: () => void
  back?: ReactNode
  onTablets: () => void
  onLight: () => void
  onWindow: OnWindow
}) {
  return <TopBar onWindow={onWindow} tools={<>
    <IconButton icon="tablet" label="连接平板" onClick={onTablets} />
    <IconButton icon="light" label="切换日夜" onClick={onLight} />
  </>}>
    {back ?? <nav aria-label="主导航">{([['library', '剧本'], ['settings', '设置']] as const).map(([id, name]) =>
      <button key={id} type="button" className={`nv${page === id ? ' on' : ''}`} aria-current={page === id ? 'page' : undefined} onClick={() => onPage(id)}>{name}</button>)}
      {onHost && <button type="button" className="nv" onClick={onHost}>回主持台</button>}</nav>}
  </TopBar>
}

/** 选中的排第一，后面接着转一圈；人数对的在前，不对的退到后面。 */
export function arrange(books: readonly Book[], picked: string, people: number) {
  const turn = (list: readonly Book[]) => {
    const at = list.findIndex(book => book.id === picked)
    return at < 0 ? [...list] : [...list.slice(at), ...list.slice(0, at)]
  }
  const fit = turn(books.filter(book => book.players === people))
  const rest = turn(books.filter(book => book.players !== people))
  const first = rest[0]?.id === picked ? rest.shift()! : fit.shift()
  return { order: [...(first ? [first] : []), ...fit, ...rest], fits: fit.length }
}

const BASE = { w: 356, h: 524 }
const MID = 196 / BASE.w
const LOW = 150 / BASE.w
function place(index: number, fits: number, narrow: boolean) {
  if (index === 0) return { x: 0, scale: narrow ? 0.82 : 1, low: false }
  const start = narrow ? 740 : 854
  const mids = Math.min(index - 1, fits) * 220
  const low = index > fits
  return { x: start + mids + (low ? (fits ? 34 : 0) + (index - 1 - fits) * 174 : 0), scale: low ? LOW : MID, low }
}

function Rack({ books, picked, people, onPick, onOpen, narrow }: Pick<LibraryProps, 'picked' | 'people' | 'onPick' | 'onOpen'> & { books: readonly Book[]; narrow: boolean }) {
  const rack = useRef<HTMLDivElement>(null)
  const { order, fits } = useMemo(() => arrange(books, picked, people), [books, picked, people])
  const last = useRef(new Map<string, number>())
  const moved = useRef(false)
  const step = (by: number) => {
    // 按不转圈的次序走，不然人数对的那几本会自己绕圈，后面的永远翻不到
    const line = [...books.filter(book => book.players === people), ...books.filter(book => book.players !== people)]
    const next = line[(line.findIndex(book => book.id === picked) + by + line.length) % line.length]
    if (next.id !== picked) { moved.current = true; onPick(next.id) }
  }
  const latest = useRef(step)
  useEffect(() => {
    latest.current = step
    last.current = new Map(order.map((book, k) => [book.id, k]))
  })
  useEffect(() => {
    if (moved.current) rack.current?.querySelector<HTMLElement>('[aria-selected=true]')?.focus({ preventScroll: true })
    moved.current = false
  }, [picked])
  useEffect(() => {
    const node = rack.current
    if (!node) return
    let at = 0
    const wheel = (event: WheelEvent) => {
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      if (Math.abs(delta) < 8) return
      event.preventDefault()
      if (event.timeStamp - at < 260) return
      at = event.timeStamp
      latest.current(delta > 0 ? 1 : -1)
    }
    node.addEventListener('wheel', wheel, { passive: false })
    // 刚进来还没点过任何东西，左右键也能换书
    const arrow = (event: globalThis.KeyboardEvent) => {
      if (document.activeElement !== document.body || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft')) return
      latest.current(event.key === 'ArrowRight' ? 1 : -1)
    }
    window.addEventListener('keydown', arrow)
    return () => { node.removeEventListener('wheel', wheel); window.removeEventListener('keydown', arrow) }
  }, [])
  const key = (event: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
    if (by) { event.preventDefault(); step(by) }
    if (event.key === 'Enter' && onOpen) { event.preventDefault(); onOpen(picked) }
  }
  return <div className="rack" ref={rack} role="listbox" aria-label="剧本架" aria-orientation="horizontal" tabIndex={-1} onKeyDown={key}>
    {fits > 0 && order.length > fits + 1 && <span className="cut" style={{ transform: `translateX(${place(fits, fits, narrow).x + 196 + 26}px)` }} />}
    {/* 按固定次序渲染，只换位置，封面才会滑过去而不是重画 */}
    {books.map(book => {
      const index = order.indexOf(book)
      const { x, scale, low } = place(index, fits, narrow)
      const from = last.current.get(book.id)
      // 从头绕到尾的那本直接到位，不横穿整个书架
      const jump = from !== undefined && Math.abs(from - index) > Math.max(2, order.length / 2)
      return <button key={book.id} type="button" role="option" aria-selected={index === 0} tabIndex={index === 0 ? 0 : -1}
        aria-label={`${book.title}，${book.players} 人${book.missing ? `，${book.missing}` : ''}`} className={`cov${low ? ' low' : ''}${jump ? ' jump' : ''}`}
        style={{ transform: `translateX(${x}px) scale(${scale})`, zIndex: 20 - Math.min(19, index), visibility: x > 2600 ? 'hidden' : undefined }}
        onClick={() => { if (index === 0) onOpen?.(book.id); else { moved.current = true; onPick(book.id) } }}>
        <Cover book={book} width={BASE.w} height={BASE.h} />
        {book.progress !== undefined && <span className="fill" style={{ transform: `scaleY(${1 - book.progress / 100})` }} />}
      </button>
    })}
  </div>
}

type Sort = 'recent' | 'title' | 'players' | 'ready'
const SORTS = [{ id: 'recent', label: '最近玩的' }, { id: 'title', label: '按名字' }, { id: 'players', label: '按人数' }, { id: 'ready', label: '能开局的' }]
const plain = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s/g, '')
/** 全部剧本（p04）。books 按最近玩的给，其余排法在这里算。 */
function AllBooks({ books, picked, onPick, onClose }: { books: readonly Book[]; picked: string; onPick: (id: string) => void; onClose: () => void }) {
  const [find, setFind] = useState('')
  const [sort, setSort] = useState<Sort>('recent')
  const shown = books.filter(book => plain(book.title).includes(plain(find)) && (sort !== 'ready' || (!book.missing && book.progress === undefined)))
  if (sort === 'title') shown.sort((a, b) => a.title.localeCompare(b.title, 'zh'))
  if (sort === 'players') shown.sort((a, b) => a.players - b.players)
  return <section className="allb" aria-label="全部剧本" onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onClose() } }}>
    <div className="r hd">
      <label className="inp"><Icon name="search" /><input type="search" autoFocus aria-label="找剧本" placeholder="找剧本" value={find} onChange={event => setFind(event.target.value)} /></label>
      <span className="g" />
      <Seg label="怎么排" options={SORTS} value={sort} onPick={id => setSort(id as Sort)} />
      <button type="button" className="tx" onClick={onClose}>收起</button>
    </div>
    {shown.length ? <ul className="sc">{shown.map(book => <li key={book.id} className={book.missing || book.progress !== undefined ? 'no' : undefined}>
      <button type="button" aria-pressed={book.id === picked} onClick={() => onPick(book.id)}>
        <span className="cov"><Cover book={book} width={180} height={264} /></span>
        <b className="s">{book.title}</b>
        <span className="t2">{book.players} 人{book.progress !== undefined ? `，正在导入 ${Math.round(book.progress)}%` : book.missing ? `，${book.missing}` : book.stopped ? '，玩到一半' : ''}</span>
      </button></li>)}</ul>
      : <p className="none" role="status">{find ? '没有找到' : '还没有能开局的本'}</p>}
  </section>
}

export interface LibraryProps {
  tone: 'lit' | 'dim'
  top: Omit<Parameters<typeof PageTop>[0], 'page' | 'back'>
  /** 按最近玩的排。传 null 是还在读 */
  books: readonly Book[] | null
  picked: string
  onPick: (id: string) => void
  /** 今晚几个人。换人数时由外面顺手选中第一本人数对的 */
  people: number
  onPeople: (people: number) => void
  /** 选中这本能做的事。第一个是主按钮；正在导入的不要给开局 */
  actions: readonly BookAction[]
  /** 点大封面或按回车 */
  onOpen?: (id: string) => void
  all: { open: boolean; onToggle: (open: boolean) => void }
  onImport: () => void
  /** 接得住拖进来的文件夹才给；不给就只写选文件夹 */
  onDrop?: (files: DataTransfer) => void
  importing?: boolean
  error?: { text: string; onRetry?: () => void }
  /** 读不出来的剧本包有几个 */
  damaged?: number
  /** 看原件、选封面：换掉整个书架，顶栏留着 */
  page?: ReactNode
  /** 顶栏左边换成返回（选封面时） */
  onBack?: () => void
  /** 导入时写「不导了」 */
  backLabel?: string
  children?: ReactNode
}

/** 书架（p03 到 p06）。 */
export function Library(p: LibraryProps) {
  const [over, setOver] = useState(false)
  const counts = [...new Set(p.books?.map(book => book.players))].sort((a, b) => a - b)
  const book = p.books?.find(item => item.id === p.picked) ?? p.books?.[0]
  // 上次选的人数可能一本都没有了，跟着选中的书走
  const people = counts.includes(p.people) ? p.people : book?.players ?? p.people
  const drop = p.onDrop && {
    onDragOver: (event: DragEvent) => { event.preventDefault(); setOver(true) },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) },
    onDrop: (event: DragEvent) => { event.preventDefault(); setOver(false); p.onDrop?.(event.dataTransfer) },
  }
  return <Screen tone={p.tone} data-testid="v3-library">{narrow => <>
    <PageTop {...p.top} page="library" back={p.onBack && <button type="button" className="tx" onClick={p.onBack}>{!p.backLabel && <Icon name="prev" />}{p.backLabel ?? '返回'}</button>} />
    {p.page ? <main className="lib">{p.page}</main> : <main className="lib" {...drop}>
      {p.all.open && p.books?.length ? <AllBooks books={p.books} picked={p.picked} onClose={() => p.all.onToggle(false)}
        onPick={id => { p.onPick(id); p.all.onToggle(false) }} />
      : !p.books ? <h1 className="ask" role="status">正在把书摆上架</h1>
      : !book ? <>
        <h1 className="ask">先放一本剧本进来</h1>
        <p className="t2 sub1">{p.onDrop ? '把整个剧本文件夹拖进来就行' : '选整个剧本文件夹就行'}，图片、PDF、音频都收。</p>
        <button type="button" className={`drop${over ? ' over' : ''}`} disabled={p.importing} onClick={p.onImport}>
          <Icon name="folder" /><span className="bt">{over ? '松手就开始' : p.importing ? '正在打开' : '选文件夹'}</span>
        </button>
      </> : <>
        <h1 className="ask" aria-label={`今晚 ${people} 个人，玩哪本`}>今晚
          <span role="group" aria-label="今晚几个人">{counts.map(count => <button key={count} type="button" className="num" aria-pressed={count === people}
            aria-label={`${count} 个人`} onClick={() => p.onPeople(count)}>{count === people ? <Mark>{count}</Mark> : count}</button>)}</span>个人，玩哪本</h1>
        <div className="r acts">
          <button type="button" className="tx" onClick={() => p.all.onToggle(true)}><Icon name="grid" />全部</button>
          <button type="button" className="tx" disabled={p.importing} onClick={p.onImport}><Icon name="plus" />导入剧本</button>
        </div>
        <Rack books={p.books} picked={book.id} people={people} onPick={p.onPick} onOpen={p.onOpen} narrow={narrow} />
        <div className="now1" key={book.id} aria-live="polite">
          <h2 className={[...book.title].length > 8 ? 'long' : undefined}>{book.title}</h2>
          {book.about && <p className="t2 ab">{book.about}</p>}
          {book.progress !== undefined ? <p>正在导入，{Math.round(book.progress)}%</p>
            : book.missing ? <p>{book.missing}</p>
            : book.stopped && <p>上次停在 <b className="s"><Mark>{book.stopped}</Mark></b></p>}
          {book.players !== people && <p className="t2">这本要 {book.players} 个人</p>}
          <div className="r">{p.actions.map((action, k) => <button key={action.label} type="button" className={k ? 'tx' : 'bt'} disabled={action.busy} onClick={action.onPress}>{action.label}</button>)}</div>
        </div>
        {over && <div className="over1">松手就开始导入</div>}
      </>}
      {p.error && <p className="say1" role="alert">{p.error.text}{p.error.onRetry && <button type="button" className="tx" onClick={p.error.onRetry}>重试</button>}</p>}
      {!p.error && Boolean(p.damaged) && <p className="say1" role="status">有 {p.damaged} 本读不出来，原文件没动过</p>}
    </main>}
    {p.children}
  </>}</Screen>
}

/** 启动和打不开（p01、p02）。程序主体还没加载好时也要能画出来，所以不依赖任何数据。 */
export function Boot({ tone = 'lit', progress, error, onWindow }: {
  tone?: 'lit' | 'dim'
  /** 0 到 100；不知道就不传，线自己来回走 */
  progress?: number
  error?: { title: string; text: string; onRetry?: () => void; onLogs?: () => void; onCopy?: () => void | Promise<void> }
  onWindow?: OnWindow
}) {
  const [copied, setCopied] = useState(false)
  return <Screen tone={tone} className="boot0" data-testid="v3-boot">{() => <>
    {onWindow && <TopBar onWindow={onWindow} />}
    {error ? <main role="alert">
      <h1>{error.title}</h1>
      <p className="t2">{error.text}</p>
      <div className="r">
        {error.onRetry && <button type="button" className="bt" onClick={error.onRetry}>重试</button>}
        {error.onLogs && <button type="button" className="tx" onClick={error.onLogs}>打开日志文件夹</button>}
        {error.onCopy && <button type="button" className="tx" onClick={() => { void Promise.resolve(error.onCopy?.()).then(() => setCopied(true), () => {}) }}>{copied ? '复制好了' : '复制错误信息'}</button>}
      </div>
    </main> : <main role="status">
      <img src={logo} alt="" />
      <h1>正在把桌子摆好</h1>
      <div className={`line1${progress === undefined ? ' run' : ''}`}><i style={{ '--w': `${progress ?? 34}%` } as CSSProperties} /></div>
    </main>}
  </>}</Screen>
}
