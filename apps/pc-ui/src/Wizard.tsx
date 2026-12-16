import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { ChevronDown, FolderOpen, Minus, Moon, Plus, Square, Sun, X } from 'lucide-react'
import { SeatDots, TopNavItem } from './components/ui'
import { playUiSound } from './ui-sound'
import { durationMs, ease as designEase } from './styles/designSpec.generated'

export type Theme = 'dark' | 'light'
type Category = 'unclassified' | 'role' | 'clue' | 'manual'
type Material = { id: string; name: string; pages: number; category: Category }
type Phase = { id: number; title: string; tag: string; duration: string; pages: number[]; cited: number }

const steps = ['选文件夹', '分清材料', '提取文本', '核对流程', '完成导入']
const categories: { id: Category; label: string }[] = [
  { id: 'unclassified', label: '未归类' },
  { id: 'role', label: '角色本' },
  { id: 'clue', label: '线索卡' },
  { id: 'manual', label: '流程手册' },
]
const initialMaterials: Material[] = [
  { id: 'role-a', name: '角色本 · 1-3号位.pdf', pages: 12, category: 'role' },
  { id: 'role-b', name: '角色本 · 4-6号位.pdf', pages: 12, category: 'role' },
  { id: 'clue-a', name: '线索卡 第一轮.pdf', pages: 18, category: 'clue' },
  { id: 'manual-a', name: '组织者手册.pdf', pages: 36, category: 'manual' },
  { id: 'unknown-a', name: '未命名 07.pdf', pages: 2, category: 'unclassified' },
]
const initialPhases: Phase[] = [
  { id: 1, title: '阅读剧本', tag: '阅读', duration: '15 分钟', pages: [1, 2, 3], cited: 1 },
  { id: 2, title: '开场陈述', tag: '陈述', duration: '10 分钟', pages: [1, 2, 3], cited: 2 },
  { id: 3, title: '集中讨论', tag: '讨论', duration: '25 分钟', pages: [2, 3, 4], cited: 4 },
  { id: 4, title: '第一轮搜证', tag: '搜证', duration: '20 分钟', pages: [1, 2, 3, 4, 5], cited: 2 },
  { id: 5, title: '投票揭秘', tag: '投票', duration: '15 分钟', pages: [4, 5], cited: 5 },
]
const seatNames = ['一号位', '二号位', '三号位', '四号位', '五号位', '六号位']
const fileNames = ['角色本 · 全六位.pdf', '组织者手册.pdf', '线索卡 第一轮.pdf', '未命名 07.pdf']
const filePages = [24, 36, 18, 2]

export function StageRail({ active }: { active: number }) {
  const progress = `${Math.max(0, Math.min(100, active / (steps.length - 1) * 100))}%`
  return <div className="steps"><div className="rail" role="group" aria-label="导入进度">
    <div className="ln"><i style={{ width: progress }} /></div>
    {steps.map((label, index) => <div key={label} className={`node${index < active ? ' done' : ''}${index === active ? ' cur' : ''}`} style={{ left: `calc(6px + (100% - 12px) * ${index / (steps.length - 1)})` }}>
      <b aria-hidden="true" />{label}
    </div>)}
  </div></div>
}

export function Topbar({ theme, onThemeChange, onCancel, onOpenQr }: { theme: Theme; onThemeChange: (theme: Theme) => void; onCancel: () => void; onOpenQr?: () => void }) {
  return <div className="topbar" role="toolbar" aria-label="应用工具栏">
    <i className="logo" aria-hidden="true" />
    <nav aria-label="主导航">
      <TopNavItem active onClick={onCancel}>剧本库</TopNavItem>
      <TopNavItem disabled>主持</TopNavItem>
      <TopNavItem disabled>设置</TopNavItem>
    </nav>
    <span className="ctr" />
    <button className="pill p2-top-action" type="button" onClick={onCancel}>取消导入</button>
    {onOpenQr ? <button className="pill p2-top-action" type="button" aria-label="平板扫码" onClick={onOpenQr}>平板扫码</button> : <span className="pill p2-top-action">平板扫码</span>}
    <button className="pill p2-top-action" type="button" aria-label={theme === 'dark' ? '切换到日间主题' : '切换到夜间主题'} onClick={() => onThemeChange(theme === 'dark' ? 'light' : 'dark')}>
      {theme === 'dark' ? <Sun size={14} strokeWidth={1.6} /> : <Moon size={14} strokeWidth={1.6} />}
    </button>
    <span className="win" aria-hidden="true"><Minus size={13} /><Square size={11} /><X size={14} /></span>
  </div>
}

export function PageThumb({ page, cited }: { page: number; cited: boolean }) {
  return <div className={`pg-thumb${cited ? ' cited' : ''}`} role="img" aria-label={`组织者手册第 ${page} 页`}>
    <i /><i className="sh" /><i /><span>第 {page} 页</span>
  </div>
}

export function Wizard({ onCancel, onFinish, theme, onThemeChange }: {
  onCancel: () => void
  onFinish: () => void
  theme: Theme
  onThemeChange: (theme: Theme) => void
}) {
  const [step, setStep] = useState(1)
  const [folderPhase, setFolderPhase] = useState<'idle' | 'flying' | 'loaded'>('idle')
  const [folderReady, setFolderReady] = useState(false)
  const [visibleFiles, setVisibleFiles] = useState<Set<number>>(() => new Set())
  const [playerCount, setPlayerCount] = useState(6)
  const [dotKey, setDotKey] = useState(0)
  const [countPop, setCountPop] = useState(false)
  const [hitCountButton, setHitCountButton] = useState<'minus' | 'plus' | null>(null)
  const [materials, setMaterials] = useState<Material[]>(() => initialMaterials.map(material => ({ ...material })))
  const [openCategory, setOpenCategory] = useState<string | null>(null)
  const [bumpCategory, setBumpCategory] = useState<Category | null>(null)
  const [phases, setPhases] = useState<Phase[]>(() => initialPhases.map(phase => ({ ...phase })))
  const [evidenceFor, setEvidenceFor] = useState<number | null>(null)
  const [activePhase, setActivePhase] = useState<number | null>(null)
  const [pickedPhase, setPickedPhase] = useState<number | null>(null)
  const [rowCount, setRowCount] = useState(2)
  const [columnCount, setColumnCount] = useState(2)
  const [mirror, setMirror] = useState(false)
  const [growingHorizontal, setGrowingHorizontal] = useState<number | null>(null)
  const [growingVertical, setGrowingVertical] = useState<number | null>(null)
  const [poppedDimension, setPoppedDimension] = useState<'rows' | 'columns' | null>(null)
  const [hitDimension, setHitDimension] = useState<string | null>(null)
  const [assignments, setAssignments] = useState<Record<string, number | null>>({ '01': null, '02': null, '03': 2, '04': 3, '05': 4, '06': 5 })
  const [selectedCard, setSelectedCard] = useState<string | null>(null)
  const [pulsingSeat, setPulsingSeat] = useState<number | null>(null)
  const [finished, setFinished] = useState(false)
  const stageRef = useRef<HTMLDivElement>(null)
  const fileRefs = useRef(new Map<string, HTMLDivElement>())
  const phaseRefs = useRef(new Map<number, HTMLDivElement>())
  const cardRefs = useRef(new Map<string, HTMLButtonElement>())
  const seatRefs = useRef(new Map<number, HTMLButtonElement>())
  const filePositions = useRef(new Map<string, number>())
  const phasePositions = useRef(new Map<number, number>())
  const timers = useRef<number[]>([])

  const schedule = (callback: () => void, delay: number) => {
    const timer = window.setTimeout(callback, delay)
    timers.current.push(timer)
    return timer
  }

  useEffect(() => {
    if (!openCategory) return
    const onDocClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('.cpill,.dd')) setOpenCategory(null)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenCategory(null)
    }
    document.addEventListener('click', onDocClick)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('click', onDocClick)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [openCategory])

  useEffect(() => {
    const activeTimers = timers.current
    if (stageRef.current) stageRef.current.style.transform = ''
    return () => {
      activeTimers.forEach(window.clearTimeout)
    }
  }, [])

  useLayoutEffect(() => {
    if (!filePositions.current.size || prefersReducedMotion()) return
    const scale = stageRef.current ? stageRef.current.getBoundingClientRect().width / stageRef.current.offsetWidth || 1 : 1
    fileRefs.current.forEach((element, id) => {
      const oldTop = filePositions.current.get(id)
      if (oldTop === undefined) return
      const dy = (oldTop - element.getBoundingClientRect().top) / scale
      if (Math.abs(dy) > 0.5) element.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: durationMs('--dur-520'), easing: designEase('--ease-0d25-1d3-0d4-1') })
    })
    filePositions.current.clear()
  }, [materials])

  useLayoutEffect(() => {
    if (!phasePositions.current.size || prefersReducedMotion()) return
    const scale = stageRef.current ? stageRef.current.getBoundingClientRect().width / stageRef.current.offsetWidth || 1 : 1
    phaseRefs.current.forEach((element, id) => {
      const oldTop = phasePositions.current.get(id)
      if (oldTop === undefined) return
      const dy = (oldTop - element.getBoundingClientRect().top) / scale
      if (Math.abs(dy) > 0.5) element.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: durationMs('--dur-480'), easing: designEase('--ease-0d2-0d8-0d2-1') })
    })
    phasePositions.current.clear()
  }, [phases])

  function loadFolder() {
    if (folderPhase !== 'idle') return
    setFolderPhase('flying')
    playUiSound('tap')
    schedule(() => {
      setFolderPhase('loaded')
      playUiSound('land')
      fileNames.forEach((_, index) => schedule(() => {
        setVisibleFiles(current => new Set(current).add(index))
        playUiSound('tap')
      }, 120 + index * 110))
      schedule(() => setFolderReady(true), 120 + (fileNames.length - 1) * 110 + 450)
    }, 700)
  }

  function changePlayerCount(delta: number, button: 'minus' | 'plus') {
    const next = Math.max(3, Math.min(12, playerCount + delta))
    if (next === playerCount) return
    setPlayerCount(next)
    setDotKey(current => current + 1)
    setCountPop(true)
    setHitCountButton(button)
    schedule(() => setCountPop(false), 280)
    schedule(() => setHitCountButton(null), 220)
    playUiSound('tap')
  }

  function moveMaterial(id: string, category: Category) {
    const material = materials.find(item => item.id === id)
    if (!material || material.category === category) { setOpenCategory(null); return }
    filePositions.current = new Map([...fileRefs.current].map(([key, element]) => [key, element.getBoundingClientRect().top]))
    setMaterials(current => current.map(item => item.id === id ? { ...item, category } : item))
    setOpenCategory(null)
    setBumpCategory(category)
    schedule(() => setBumpCategory(null), 700)
    playUiSound('land')
  }

  function movePhase(sourceId: number, targetId: number) {
    if (sourceId === targetId) return
    phasePositions.current = new Map([...phaseRefs.current].map(([id, element]) => [id, element.getBoundingClientRect().top]))
    setPhases(current => {
      const from = current.findIndex(phase => phase.id === sourceId)
      const target = current.findIndex(phase => phase.id === targetId)
      if (from < 0 || target < 0) return current
      const next = [...current]
      const [moved] = next.splice(from, 1)
      next.splice(next.findIndex(phase => phase.id === targetId), 0, moved)
      return next
    })
    setActivePhase(sourceId)
    setPickedPhase(sourceId)
    schedule(() => setPickedPhase(null), 700)
    playUiSound('land')
  }

  function resizeCards(dimension: 'rows' | 'columns', delta: number, control: string) {
    const previousRows = rowCount
    const previousColumns = columnCount
    const nextRows = dimension === 'rows' ? Math.max(1, Math.min(4, rowCount + delta)) : rowCount
    const nextColumns = dimension === 'columns' ? Math.max(1, Math.min(4, columnCount + delta)) : columnCount
    if (nextRows === previousRows && nextColumns === previousColumns) return
    setRowCount(nextRows)
    setColumnCount(nextColumns)
    setGrowingHorizontal(nextRows > previousRows ? nextRows - 2 : null)
    setGrowingVertical(nextColumns > previousColumns ? nextColumns - 2 : null)
    setPoppedDimension(dimension)
    setHitDimension(control)
    schedule(() => setPoppedDimension(null), 280)
    schedule(() => setHitDimension(null), 220)
    playUiSound('tap')
  }

  function toggleMirror() {
    setMirror(current => !current)
    playUiSound('land')
  }

  function assignCard(cardId: string, seatIndex: number) {
    if (assignments[cardId] !== null) return
    setSelectedCard(null)
    const stage = stageRef.current
    const card = cardRefs.current.get(cardId)
    const slot = seatRefs.current.get(seatIndex)
    const finish = () => {
      setAssignments(current => ({ ...current, [cardId]: seatIndex }))
      setPulsingSeat(seatIndex)
      schedule(() => setPulsingSeat(null), 320)
      playUiSound('land')
    }
    if (prefersReducedMotion() || !stage || !card || !slot || typeof Element.prototype.animate !== 'function') { finish(); return }

    const stageRect = stage.getBoundingClientRect()
    const scale = stageRect.width / stage.offsetWidth || 1
    const cardRect = card.getBoundingClientRect()
    const slotRect = slot.getBoundingClientRect()
    const x0 = (cardRect.left - stageRect.left) / scale
    const y0 = (cardRect.top - stageRect.top) / scale
    const x1 = (slotRect.left - stageRect.left + (slotRect.width - cardRect.width) / 2) / scale
    const y1 = (slotRect.top - stageRect.top + (slotRect.height - cardRect.height) / 2) / scale
    const cx = (x0 + x1) / 2
    const cy = Math.min(y0, y1) - 108
    const flyer = document.createElement('div')
    flyer.className = 'fly-card'
    const page = document.createElement('div')
    page.className = 'mini-p'
    for (let index = 0; index < 3; index += 1) page.appendChild(document.createElement('i'))
    const label = document.createElement('div')
    label.className = 'cname'
    label.textContent = `线索 ${cardId}`
    flyer.append(page, label)
    stage.appendChild(flyer)
    const frames = Array.from({ length: 9 }, (_, index) => {
      const t = index / 8
      const u = 1 - t
      const x = u * u * x0 + 2 * u * t * cx + t * t * x1
      const y = u * u * y0 + 2 * u * t * cy + t * t * y1
      const scaleAt = 1 + Math.sin(t * Math.PI) * 0.14 - t * 0.16
      const rotation = Math.sin(t * Math.PI) * -6
      return { transform: `translate(${x}px,${y}px) scale(${scaleAt}) rotate(${rotation}deg)`, opacity: index === 8 ? 0.35 : 1 }
    })
    const animation = flyer.animate(frames, { duration: durationMs('--dur-600'), easing: designEase('--ease-0d25-0d8-0d3-1'), fill: 'forwards' })
    animation.onfinish = () => { flyer.remove(); finish() }
  }

  function completeImport() {
    if (finished) { onFinish(); return }
    if (Object.values(assignments).some(seat => seat === null)) return
    setFinished(true)
    playUiSound('done')
  }

  const sceneId = `p2s${step}`
  const railStep = step === 1 ? 0 : step === 2 ? 1 : step === 3 ? 3 : 4
  const unclassifiedCount = materials.filter(material => material.category === 'unclassified').length
  const remainingCount = Object.values(assignments).filter(seat => seat === null).length
  const seatCounts = seatNames.map((_, seat) => Object.values(assignments).filter(value => value === seat).length)

  return <div className="p2-wizard">
    <div ref={stageRef} id={sceneId} className={`stage p2-stage${step === 1 && folderPhase !== 'idle' ? ` ${folderPhase}` : ''}${step === 5 && finished ? ' done' : ''}`} data-testid="p2-stage">
      <div className="bgx" />
      <Topbar theme={theme} onThemeChange={onThemeChange} onCancel={onCancel} />
      <StageRail active={railStep} />

      {step === 1 && <>
        <div className="work glass">
          <h3 className="disp">选文件夹 <small>{folderPhase === 'loaded' ? '已扫描 4 组材料' : '等待选入材料'}</small></h3>
          <div id="p2s1Drop" className="drop" role="button" tabIndex={0} onClick={loadFolder} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); loadFolder() } }} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); loadFolder() }}>
            <div className="drop-head">
              <div className="fslot"><FolderOpen className="ghost-ic" size={28} strokeWidth={1.6} /><div className="fly-folder"><FolderOpen size={30} strokeWidth={1.6} /></div></div>
              <div className="fmeta"><b>{folderPhase === 'loaded' ? '示例剧目一' : '拖入剧本文件夹'}</b><span>{folderPhase === 'loaded' ? '4 份文件 · 共 80 页' : '自动扫描角色本、线索与手册'}</span></div>
            </div>
            <div className="files p2-files">{fileNames.map((name, index) => <div key={name} className={`frow${visibleFiles.has(index) ? ' in' : ''}`} data-testid="import-file-row"><i /><span className="fn">{name}</span><span className="fp">{filePages[index]} 页</span></div>)}</div>
          </div>
        </div>
        <aside className="side glass">
          <div className="slab"><span>人数设定</span><span>{playerCount} 人局</span></div>
          <div className="stepper">
            <button type="button" className={`cbtn press${hitCountButton === 'minus' ? ' hit' : ''}`} aria-label="减少人数" onClick={() => changePlayerCount(-1, 'minus')}><Minus size={18} strokeWidth={1.6} /></button>
            <div className={`pnum${countPop ? ' pop' : ''}`}>{playerCount}</div>
            <button type="button" className={`cbtn press${hitCountButton === 'plus' ? ' hit' : ''}`} aria-label="增加人数" onClick={() => changePlayerCount(1, 'plus')}><Plus size={18} strokeWidth={1.6} /></button>
          </div>
          <div className="punit">位玩家</div>
          <SeatDots key={dotKey} count={playerCount} label={`${playerCount} 位玩家`} className="pdots" />
          <div className="foot"><span>已识别</span><span>{folderPhase === 'loaded' ? '4 组 · 80 页' : '0 组 · 0 页'}</span></div>
        </aside>
      </>}

      {step === 2 && <>
        <div className="work glass">
          <div className="whead"><h3 className="disp">分清材料</h3><div className={`stat${unclassifiedCount ? ' warn' : ''}`}><i /><span>{unclassifiedCount ? `还有 ${unclassifiedCount} 组没归类` : '都归好类了'}</span></div></div>
          <div className="groups">
            {categories.map(category => {
              const rows = materials.filter(material => material.category === category.id)
              return <div key={category.id} className={`mgrp${rows.length === 0 ? ' empty' : ''}`} data-grp={category.id}>
                <div className="mgrp-h">{category.label} <em>{rows.length}</em></div>
                <div className="mgrp-list">{rows.map(material => <div key={material.id} ref={element => { if (element) fileRefs.current.set(material.id, element); else fileRefs.current.delete(material.id) }} className={`mrow${openCategory === material.id ? ' open' : ''}`} data-cat={category.id} data-pages={material.pages}>
                  <span className="mn">{material.name}</span><span className="mp">{material.pages} 页</span>
                  <div className="cat-wrap">
                    <button className="cpill press" type="button" data-cat={category.id} aria-expanded={openCategory === material.id} onClick={event => { event.stopPropagation(); setOpenCategory(current => current === material.id ? null : material.id); playUiSound('tap') }}>
                      <i /><span>{category.label}</span><span className="sr-only">（{material.name} 分类）</span><ChevronDown size={12} strokeWidth={1.6} />
                    </button>
                    <div className="dd glass" role="menu" aria-hidden={openCategory !== material.id} aria-label={`${material.name} 分类选项`}>
                      {categories.map(option => <button key={option.id} className={`dd-item${category.id === option.id ? ' cur' : ''}`} type="button" role="menuitem" onClick={event => { event.stopPropagation(); moveMaterial(material.id, option.id) }}><span>{option.label}</span><i className="cur-dot" /></button>)}
                    </div>
                  </div>
                </div>)}</div>
              </div>
            })}
          </div>
        </div>
        <aside className="side glass">
          <div className="nm"><span>示例剧目一</span><span>{playerCount} 人</span></div>
          <div className="sum-list">{categories.filter(category => category.id !== 'unclassified').concat(categories[0]).map(category => {
            const rows = materials.filter(material => material.category === category.id)
            const pageCount = rows.reduce((total, row) => total + row.pages, 0)
            const color = category.id === 'unclassified' ? 'var(--warn)' : category.id === 'role' ? 'color-mix(in srgb,var(--brass) 58%,var(--ink))' : category.id === 'clue' ? 'var(--brass)' : 'var(--ink2)'
            return <div key={category.id} className={`sum-row${bumpCategory === category.id ? ' bump' : ''}`} data-sum={category.id}><span className="sl"><i style={{ background: color }} />{category.label}</span><span className="sr" data-testid={`summary-${category.id}`}><b>{rows.length}</b>组 · {pageCount} 页</span></div>
          })}</div>
          <div className="tip">每组材料归入对应分类，提取文本后将按类别分发给主持人与玩家平板。</div>
        </aside>
      </>}

      {step === 3 && <>
        <div className="work glass">
          <div className="whead"><h3 className="disp">核对流程</h3><span>共 5 环</span></div>
          {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Draggable phase card; keyboard reordering uses the grip button */}
          <div className="plist">{phases.map((phase, index) => <div key={phase.id} ref={element => { if (element) phaseRefs.current.set(phase.id, element); else phaseRefs.current.delete(phase.id) }} className={`pcard${pickedPhase === phase.id ? ' picked' : ''}${evidenceFor === phase.id ? ' ev-open' : ''}`} data-testid={`phase-card-${phase.id}`} data-pid={phase.id} draggable onDragStart={event => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', String(phase.id)); setPickedPhase(phase.id); playUiSound('tap') }} onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'move' }} onDrop={event => { event.preventDefault(); const sourceId = Number(event.dataTransfer.getData('text/plain')); if (sourceId) movePhase(sourceId, phase.id) }} onDragEnd={() => schedule(() => setPickedPhase(null), 700)}>
            <div className="prow">
              <button className="grip" type="button" aria-label={`将${phase.title}上移`} onClick={() => { if (index > 0) movePhase(phase.id, phases[index - 1].id) }}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M5 7h14M5 12h14M5 17h14" /></svg></button>
              <span className="pidx">{String(index + 1).padStart(2, '0')}</span>
              <div className="pinfo"><b data-testid="phase-title">{phase.title}</b><span className="ptag">{phase.tag}</span></div>
              <span className="pdur">{phase.duration}</span>
              <button className="press ev-btn" type="button" aria-expanded={evidenceFor === phase.id} onClick={() => { setEvidenceFor(current => current === phase.id ? null : phase.id); setActivePhase(phase.id); playUiSound('tap') }}>依据<span className="sr-only">（{phase.title}）</span></button>
            </div>
            <div className="ev-wrap"><div className="ev-inner"><div className="ev-strip"><span className="ev-label">组织者手册</span>{phase.pages.map(page => <PageThumb key={page} page={page} cited={page === phase.cited} />)}</div></div></div>
          </div>)}</div>
        </div>
        <aside className="side glass">
          <div className="nm"><span>示例剧目一</span><span>{playerCount} 人</span></div>
          <div className="mini-tl" data-testid="phase-timeline">{phases.map((phase, index) => <div key={phase.id} className={`tl-item${(activePhase === null ? index === 2 : activePhase === phase.id) ? ' hl' : ''}`}><span data-testid="timeline-title">{phase.title}</span><small>{phase.duration}</small></div>)}</div>
          <div className="ev-note">拖动左侧三条细线可调整环节顺序；点「依据」可在原位核对起草所引用的原稿页码。</div>
        </aside>
      </>}

      {step === 4 && <>
        <div className="cfg glass">
          <h3 className="disp">成包与卡版</h3>
          <div className="sub">线索卡 第一轮 · 第 1 张卡版</div>
          <div className="opt-row"><div className="lb">行数<small>纵向等分裁切</small></div><div className="step">
            <button className={`sbtn press${hitDimension === 'rows-minus' ? ' hit' : ''}`} type="button" aria-label="减少行数" onClick={() => resizeCards('rows', -1, 'rows-minus')}><Minus size={16} strokeWidth={1.6} /></button>
            <span className={`sval${poppedDimension === 'rows' ? ' pop' : ''}`} data-testid="row-count">{rowCount}</span>
            <button className={`sbtn press${hitDimension === 'rows-plus' ? ' hit' : ''}`} type="button" aria-label="增加行数" onClick={() => resizeCards('rows', 1, 'rows-plus')}><Plus size={16} strokeWidth={1.6} /></button>
          </div></div>
          <div className="opt-row"><div className="lb">列数<small>横向等分裁切</small></div><div className="step">
            <button className={`sbtn press${hitDimension === 'columns-minus' ? ' hit' : ''}`} type="button" aria-label="减少列数" onClick={() => resizeCards('columns', -1, 'columns-minus')}><Minus size={16} strokeWidth={1.6} /></button>
            <span className={`sval${poppedDimension === 'columns' ? ' pop' : ''}`} data-testid="column-count">{columnCount}</span>
            <button className={`sbtn press${hitDimension === 'columns-plus' ? ' hit' : ''}`} type="button" aria-label="增加列数" onClick={() => resizeCards('columns', 1, 'columns-plus')}><Plus size={16} strokeWidth={1.6} /></button>
          </div></div>
          <div className="opt-row"><div className="lb">左右镜像<small>双面卡版背面水平翻转</small></div><button className="sw press" type="button" aria-pressed={mirror} aria-label="左右镜像" onClick={toggleMirror}><i /></button></div>
          <div className="cfg-stat"><span>单页切出</span><span><b data-testid="card-total">{rowCount * columnCount}</b> 张卡片</span></div>
        </div>
        <div className="preview glass">
          <div className="pbadge"><i /><span data-testid="card-side">{mirror ? '背面卡背 · 左右镜像网格' : '正面卡面 · 裁切网格'}</span></div>
          <div className={`sheet${mirror ? ' flipped' : ''}`}>
            <div className="sface front"><div className="cells" style={{ gridTemplateColumns: `repeat(${columnCount}, 1fr)`, gridTemplateRows: `repeat(${rowCount}, 1fr)` }}>
              {Array.from({ length: rowCount * columnCount }, (_, index) => <div key={index} className="cell"><span className="cid">{String(index + 1).padStart(2, '0')}</span><div className="cln"><i /><i /><i /></div></div>)}
            </div><div className="cuts">{Array.from({ length: rowCount - 1 }, (_, index) => <i key={`h${index}`} className={`cut-h${growingHorizontal === index ? ' grow' : ''}`} style={{ top: `${(index + 1) / rowCount * 100}%` }} />)}{Array.from({ length: columnCount - 1 }, (_, index) => <i key={`v${index}`} className={`cut-v${growingVertical === index ? ' grow' : ''}`} style={{ left: `${(index + 1) / columnCount * 100}%` }} />)}</div></div>
            <div className="sface back"><div className="cells" style={{ gridTemplateColumns: `repeat(${columnCount}, 1fr)`, gridTemplateRows: `repeat(${rowCount}, 1fr)` }}>
              {Array.from({ length: rowCount * columnCount }, (_, index) => { const row = Math.floor(index / columnCount); const column = index % columnCount; const mirrored = row * columnCount + (columnCount - column) ; return <div key={index} className="cell"><span className="cid">{String(mirrored).padStart(2, '0')}</span><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 20 12 12 21 4 12z" /><circle cx="12" cy="12" r="2.5" /></svg></div> })}
            </div><div className="cuts">{Array.from({ length: rowCount - 1 }, (_, index) => <i key={`h${index}`} className={`cut-h${growingHorizontal === index ? ' grow' : ''}`} style={{ top: `${(index + 1) / rowCount * 100}%` }} />)}{Array.from({ length: columnCount - 1 }, (_, index) => <i key={`v${index}`} className={`cut-v${growingVertical === index ? ' grow' : ''}`} style={{ left: `${(index + 1) / columnCount * 100}%` }} />)}</div></div>
          </div>
        </div>
      </>}

      {step === 5 && <>
        <div className="cards-pane glass">
          <div className="pane-h"><h3 className="disp">线索卡 第一轮</h3><small data-testid="remaining-cards">{remainingCount ? `待分配 ${remainingCount} 张` : '已全部分配'}</small></div>
          <div className="cgrid">{Object.entries(assignments).map(([cardId, seat]) => <button key={cardId} ref={element => { if (element) cardRefs.current.set(cardId, element); else cardRefs.current.delete(cardId) }} className={`ccard press${seat !== null ? ' sent' : ''}${selectedCard === cardId ? ' lift' : ''}`} type="button" disabled={seat !== null} onClick={() => { if (seat !== null) return; setSelectedCard(cardId); playUiSound('tap') }}>
            <div className="ctop"><div className="mini-p"><i /><i /><i /></div><span className="stag">{seat === null ? '待分配' : seatNames[seat]}</span></div><div className="cname">线索 {cardId}</div>
          </button>)}</div>
        </div>
        <div className="slots-pane glass">
          <div className="pane-h"><h3 className="disp">座位槽</h3><small>{playerCount} 人局 · 按角色领取</small></div>
          <div className="sgrid">{seatNames.map((name, seat) => {
            const cardsForSeat = Object.entries(assignments).filter(([, assignedSeat]) => assignedSeat === seat).map(([cardId]) => cardId)
            return <button key={name} ref={element => { if (element) seatRefs.current.set(seat, element); else seatRefs.current.delete(seat) }} className={`sslot${cardsForSeat.length ? ' lit' : ''}${pulsingSeat === seat ? ' pulse' : ''}`} type="button" disabled={!selectedCard} onClick={() => { if (selectedCard) assignCard(selectedCard, seat) }}>
              <div className="sh"><span>{name}</span><span className="scnt" data-testid={`seat-count-${seat}`}>{seatCounts[seat]}</span></div><div className="schips">{cardsForSeat.map(cardId => <span key={cardId} className="chip">线索 {cardId}</span>)}</div><span className="sr-only">（分配到此座位）</span>
            </button>
          })}</div>
        </div>
        <div className="shelf-dock glass" data-testid="shelf-dock">
          <span className="shelf-cap">已收入剧本架</span>
          <div className="mbooks"><div className="mbook dim" style={{ '--c1': 'var(--book-tone-1-hi)', '--c2': 'var(--book-tone-1-lo)' } as CSSProperties}><span>示例剧目二</span></div><div className="mbook dim" style={{ '--c1': 'var(--book-tone-3-hi)', '--c2': 'var(--book-tone-3-lo)' } as CSSProperties}><span>示例剧目四</span></div><div className="mbook new" style={{ '--c1': 'var(--book-tone-0-hi)', '--c2': 'var(--book-tone-0-lo)' } as CSSProperties}><span>示例剧目一</span></div></div><div className="mplank" />
        </div>
      </>}

      <button className="ghost press prev" type="button" disabled={step === 1} onClick={() => { setStep(current => Math.max(1, current - 1)); playUiSound('tap') }}>上一步</button>
      {step < 5 ? <button className={`cta press next${((step === 1 && !folderReady) || (step === 2 && unclassifiedCount > 0)) ? ' off' : ''}`} type="button" disabled={(step === 1 && !folderReady) || (step === 2 && unclassifiedCount > 0)} onClick={() => { setStep(current => Math.min(5, current + 1)); playUiSound('tap') }}>
        {step === 1 ? '下一步 · 分清材料' : step === 2 ? '下一步 · 提取文本' : step === 3 ? '下一步 · 完成导入' : '下一步 · 分配领取者'}
      </button> : <button className={`cta press next${remainingCount > 0 ? ' off' : ''}`} type="button" disabled={remainingCount > 0} onClick={completeImport}>{finished ? '已收入剧本架' : '完成导入'}</button>}
    </div>
  </div>
}

function prefersReducedMotion() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
