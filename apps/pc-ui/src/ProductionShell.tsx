import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { FormEvent, KeyboardEvent, MouseEvent } from 'react'
import {
  Activity, ArrowUp, BookOpen, Check, ChevronRight, CircleAlert, CircleCheck, Compass, Copy,
  FolderOpen, Info, ListChecks, Maximize2, MessageSquare, Mic, Minus, Monitor as MonitorIcon,
  Moon, PanelLeft, PanelRight, Plus, RotateCw, Search, Settings as SettingsIcon, Settings2,
  Square, Sun, Tablet, Volume2, Wifi, X
} from 'lucide-react'
import { Button, Choice, Hint, SettingRow, Sheet, Status, Toggle } from './components/ui'
import { Input } from './components/primitives/input'
import { Textarea } from './components/primitives/textarea'
import { ScrollArea } from './components/primitives/scroll-area'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './components/primitives/tabs'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './components/primitives/dialog'
import { Sheet as PrimitiveSheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from './components/primitives/sheet'
import { TooltipProvider } from './components/primitives/tooltip'
import logoUrl from './assets/paletale.ico?url'
import { LibraryPreview } from './LibraryPreview'
import type { PreviewTab } from './LibraryPreview'
import { VoiceWindow } from './VoiceWindow'
import { isEmptyCommand } from './pc-shell-contract'
import type { PcAction, PcActionRequest, PcShellSnapshot, PcSettingsInput, PcWizardEdit } from './pc-shell-contract'
import type { PcLibraryPreview, PcLibraryRow, WebView2Adapter } from './webview2-adapter'

type Run = (request: PcActionRequest) => Promise<boolean>
const small = () => typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 1050px)').matches
function subscribeSize(listener: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {}
  const m = window.matchMedia('(max-width: 1050px)')
  m.addEventListener('change', listener)
  return () => m.removeEventListener('change', listener)
}
const narrowLib = () => typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 850px)').matches
function subscribeLib(listener: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {}
  const m = window.matchMedia('(max-width: 850px)')
  m.addEventListener('change', listener)
  return () => m.removeEventListener('change', listener)
}

function ActionButtons({ actions, run }: { actions: PcAction[]; run: Run }) {
  return <>
    {actions.filter(a => isEmptyCommand(a.command)).map(a =>
      <Button
        key={a.command}
        disabled={!a.enabled}
        variant={a.command === 'session.start' || a.command === 'session.advance' ? 'default' : 'outline'}
        onClick={() => { if (isEmptyCommand(a.command)) void run({ command: a.command, payload: {} }) }}
      >{a.label}</Button>
    )}
  </>
}

function TabletGrants({ state, run }: { state: PcShellSnapshot; run: Run }) {
  const t = state.tablet
  if (!t?.running) return null
  const edit = (operation: 'address' | 'release-role' | 'admin' | 'grant', row: number, column = 0, desired = true) =>
    void run({ command: 'tablet.edit', payload: { operation, row, column, desired } })
  return (
    <div className="tablet-grants">
      {(t.roles ?? []).map((role, i) => (
        <section key={i} className="production-wizard-row">
          <div className="production-action-strip">
            <strong>{role.label}</strong>
            <Toggle label="管理员" checked={role.admin} onChange={v => edit('admin', i, 0, v)} />
            <Button size="sm" variant="outline" onClick={() => edit('release-role', i)}>释放角色</Button>
          </div>
          {role.cards.map((c, j) => (
            <Toggle key={j} label={c.label + ' 授权'} checked={c.granted} onChange={v => edit('grant', i, j, v)} />
          ))}
        </section>
      ))}
      {t.grantStatus && <p role="status" className="muted">{t.grantStatus}</p>}
    </div>
  )
}

function Monitor({ state, run }: { state: PcShellSnapshot; run: Run }) {
  const t = state.tablet
  return (
    <ScrollArea className="monitor-scroll">
      <div className="monitor-content">
        <section className="monitor-section" data-testid="guidance">
          <h3><Compass size={16} />当前指引</h3>
          <p>{state.session.guidance || '暂无当前指引'}</p>
        </section>
        <section className="monitor-section" data-testid="tablet-status">
          <h3><Tablet size={16} />平板状态</h3>
          <Status tone={t?.running ? 'success' : t?.error ? 'error' : 'neutral'}>
            {t?.running ? '连接服务运行中' : t ? '连接服务关闭' : '状态未知'}
          </Status>
          <p className="monitor-label">接入情况</p>
          <p className="monitor-value">{t?.summary || '暂无设备接入'}</p>
          {t?.error && <p role="alert" className="error-text">{t.error}</p>}
          {t && t.joinedRoles.length > 0 && (
            <div className="devices">
              {t.joinedRoles.map((r, i) => (
                <div className="device" key={i}>
                  <span className="device-icon"><BookOpen size={15} /></span>
                  <div><strong>{r}</strong>{t.running && <p className="break-all">{t.localUrl}</p>}</div>
                </div>
              ))}
            </div>
          )}
          {t?.running && t.joinedRoles.length === 0 && <p className="monitor-caption break-all">{t.localUrl}</p>}
          <TabletGrants state={state} run={run} />
        </section>
        <section className="monitor-section">
          <h3><Activity size={16} />流程与材料</h3>
          <div className="monitor-pair"><span>待发放</span><span>{state.session.pendingMaterials.length} 项</span></div>
          <div className="monitor-pair"><span>已公开</span><span>{state.session.releasedMaterials.length} 项</span></div>
          {state.session.releasedMaterials.map((m, i) => <p key={i} className="monitor-caption">{m}</p>)}
        </section>
        <section className="monitor-section">
          <h3><Info size={16} />运行状态</h3>
          <div className="monitor-pair"><span>上下文</span><span>{state.host.contextUsage}</span></div>
          <p className="monitor-caption">{state.host.status}</p>
          {state.host.pendingCorrection && (
            <>
              <p className="monitor-caption">{state.host.pendingCorrection}</p>
              <div className="production-action-strip">
                <ActionButtons actions={state.host.actions.filter(a => a.command.includes('correction'))} run={run} />
              </div>
            </>
          )}
        </section>
      </div>
    </ScrollArea>
  )
}

function Flow({ state }: { state: PcShellSnapshot }) {
  return (
    <ScrollArea>
      <div className="flow-content">
        <p className="eyebrow">工作区</p>
        <div className="flow-title"><BookOpen size={17} /><span>{state.session.title || '未打开剧本'}</span></div>
        <p className="eyebrow flow-label">会话流程</p>
        {state.session.phases.map(p => (
          <div key={p.number} className={'flow-step ' + (p.isCurrent ? 'active' : '')} aria-current={p.isCurrent ? 'step' : undefined}>
            <span className="step-number">{String(p.number).padStart(2, '0')}</span>
            <span>{p.title}</span>
            {p.isCurrent && <ChevronRight size={14} />}
          </div>
        ))}
        <div className="flow-bottom">
          <Status tone={state.setup.modelId && state.setup.modelId !== 'none' ? 'success' : 'warning'}>
            {state.setup.modelId && state.setup.modelId !== 'none' ? '模型已配置' : '未选择模型'}
          </Status>
          <p>{state.setup.modelId || '请前往设置选择模型'}</p>
        </div>
      </div>
    </ScrollArea>
  )
}

function cleanModelLabel(label: string) {
  return label.replace(/（(?:当前选择，|上次发现，)?未验证）/g, '').trim()
}
function readPanelPref(key: string, fallback: boolean) {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : raw === '1'
  } catch {
    return fallback
  }
}

function writePanelPref(key: string, value: boolean) {
  try { localStorage.setItem(key, value ? '1' : '0') } catch { /* ignore storage error */ }
}

function ProductionHost({ state, run }: { state: PcShellSnapshot; run: Run }) {
  const narrow = useSyncExternalStore(subscribeSize, small, () => false)
  const [drawer, setDrawer] = useState<'flow' | 'monitor' | null>(null)
  const [flowOpen, setFlowOpen] = useState(() => readPanelPref('paletale.flowOpen', true))
  const [monitorOpen, setMonitorOpen] = useState(() => readPanelPref('paletale.monitorOpen', false))
  const trigger = useRef<HTMLElement | null>(null)
  const [draft, setDraft] = useState('')
  const [vote, setVote] = useState('')
  const [modelOverride, setModelOverride] = useState('')
  const [effort, setEffort] = useState<'default' | 'low' | 'medium' | 'high' | 'xhigh'>('default')
  const [submitting, setSubmitting] = useState(false)
  const [dictationUsed, setDictationUsed] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const composing = useRef(false)
  const scroll = useRef<HTMLDivElement>(null)
  const session = state.session, host = state.host
  const model = modelOverride || state.setup.modelId
  const candidates = state.setup.models.filter(m => m.availability !== 'Unavailable')
  const supported = candidates.find(m => m.id === model)?.supportedReasoningEfforts ?? []
  const selectedEffort = effort === 'default' || supported.includes(effort) ? effort : 'default'
  const canSend = host.canSend && !!draft.trim() && !!model && model !== 'none' && !submitting
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight }, [host.messages])

  function toggleFlow() {
    if (narrow) { setDrawer('flow'); return }
    setFlowOpen(v => { const next = !v; writePanelPref('paletale.flowOpen', next); return next })
  }
  function toggleMonitor() {
    if (narrow) { setDrawer('monitor'); return }
    setMonitorOpen(v => { const next = !v; writePanelPref('paletale.monitorOpen', next); return next })
  }
  async function handleVoiceToggle() {
    if (host.isSpeaking && !host.isListening) {
      await run({ command: 'voice.stop-reading', payload: {} })
    }
    await run({ command: 'voice.toggle', payload: {} })
  }

  async function send() {
    if (!canSend) return
    const sent = draft
    setSubmitting(true)
    try {
      if (await run({ command: 'host.send', payload: { text: sent, modelId: model, effort: selectedEffort } }))
        setDraft(old => old === sent ? '' : old)
    } finally {
      setSubmitting(false)
    }
  }
  function key(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !composing.current && e.keyCode !== 229) {
      e.preventDefault()
      void send()
    }
  }
  const voteAction = session.actions.find(a => a.command === 'session.vote')
  const prepared = session.state === 'Prepared'
  const mainActions = session.actions.filter(a => a.command !== 'session.vote' && a.command !== 'session.pause-resume' && a.command !== 'session.start')
  const startAction = session.actions.find(a => a.command === 'session.start')

  const layoutClass = 'host-layout' + (!narrow && !flowOpen ? ' no-flow' : '') + (!narrow && !monitorOpen ? ' no-monitor' : '')
  return (
    <div className={layoutClass} data-chat-width={state.setup.chatWidth ?? 'Standard'}>
      {!narrow && flowOpen && <aside className="flow-sidebar"><Flow state={state} /></aside>}
      <section className="host-center">
        <header className="workspace-header">
          <div className="workspace-title">
            <Button
              variant="ghost"
              size="icon"
              aria-label={narrow ? '会话流程' : (flowOpen ? '收起会话流程' : '展开会话流程')}
              title={narrow ? '会话流程' : (flowOpen ? '收起会话流程' : '展开会话流程')}
              onClick={e => { trigger.current = e.currentTarget; toggleFlow() }}
            >
              <PanelLeft size={17} />
            </Button>
            <span className="workspace-heading">主持工作台</span>
            <span className="workspace-phase"><span className="phase-dot" />{session.label}</span>
          </div>
          <div className="workspace-actions">
            <ActionButtons actions={session.actions.filter(a => a.command === 'session.pause-resume')} run={run} />
            <Button
              size="sm"
              variant={(!narrow && monitorOpen) ? 'secondary' : 'ghost'}
              aria-label={narrow ? '实时监看' : (monitorOpen ? '收起实时监看' : '展开实时监看')}
              onClick={e => { trigger.current = e.currentTarget; toggleMonitor() }}
            >
              <PanelRight size={16} />实时监看
            </Button>
          </div>
        </header>

        {!session.hasSession || prepared ? (
          <div className="ready-scroll">
            <div className="ready-stage">
              <div className="stage-symbol"><ListChecks size={30} strokeWidth={1.7} /></div>
              <p className="eyebrow">会话准备</p>
              <h1>{session.hasSession ? '准备开始这一局' : '尚未打开剧本'}</h1>
              <p className="stage-description">{session.title || '请先从剧本库选择已准备的剧本。'}</p>
              <div className="readiness">
                <div className="readiness-row">
                  {session.statusIsSuccess ? <CircleCheck className="success-text" size={20} /> : <CircleAlert className="warning-text" size={20} />}
                  <div><strong>准备状态</strong><p>{session.status}</p></div>
                  <span className={'readiness-tag ' + (session.statusIsSuccess ? 'ready' : 'blocked')}>
                    {session.statusIsSuccess ? '就绪' : '待处理'}
                  </span>
                </div>
                {session.conditions.map((c, i) => (
                  <div className="readiness-row" key={i}>
                    <CircleCheck className="success-text" size={20} />
                    <div><strong>检查项</strong><p>{c}</p></div>
                    <span className="readiness-tag ready">已核对</span>
                  </div>
                ))}
              </div>
              {session.hasSession ? (
                <ActionButtons actions={startAction ? [startAction] : []} run={run} />
              ) : (
                <Button size="lg" onClick={() => void run({ command: 'nav.library', payload: {} })}>前往剧本库</Button>
              )}
            </div>
          </div>
        ) : (
          <>
            <ScrollArea className="chat-scroll" viewportRef={scroll} viewportTestId="chat-scroll">
              <div className="conversation">
                <div className="conversation-intro">
                  <span className="small-symbol"><MessageSquare size={20} /></span>
                  <div><strong>{session.title || '主持会话'}</strong><p>本机实际会话 · 所有状态由宿主服务权威管理。</p></div>
                </div>
                {host.messages.length === 0 && (
                  <div className="chat-empty"><p>会话已就绪</p><span>可以在下方输入内容或使用快捷操作推进本局。</span></div>
                )}
                {host.messages.map(m => (
                  <article key={m.id} className={'message ' + (m.author === '主持人' ? 'user-message' : 'assistant-message')}>
                    <div className="message-author">
                      {m.author !== '主持人' && <img className="avatar" src={logoUrl} alt="" />}
                      {m.author}
                    </div>
                    <p>{m.text}</p>
                    {m.speechNote && <p className="muted">{m.speechNote}</p>}
                    {m.author !== '主持人' && (
                      <div className="message-actions">
                        <Button variant="ghost" size="sm" onClick={() => {
                          void navigator.clipboard?.writeText(m.text).then(() => setCopiedId(m.id)).catch(() => setCopiedId(null))
                        }}>
                          {copiedId === m.id ? <Check size={14} /> : <Copy size={14} />}
                          {copiedId === m.id ? '已复制' : '复制'}
                        </Button>
                        {m.canReplay && (
                          <Button variant="ghost" size="sm" onClick={() => void run({ command: 'host.replay', payload: { text: m.id } })}>
                            <Volume2 size={14} />朗读
                          </Button>
                        )}
                      </div>
                    )}
                  </article>
                ))}
                {session.revealedText && <article className="message"><h3>已公开复盘</h3><p>{session.revealedText}</p></article>}
              </div>
            </ScrollArea>

            <div className="composer-wrap">
              <div className="production-composer-extras">
                {session.restartWarning && <p role="alert" className="feedback error-text">{session.restartWarning}</p>}
                {mainActions.length > 0 && <div className="production-action-strip"><ActionButtons actions={mainActions} run={run} /></div>}
                {voteAction && (
                  <div className="production-action-strip">
                    <Input aria-label="投票汇总" value={vote} onChange={e => setVote(e.target.value)} />
                    <Button disabled={!voteAction.enabled || !vote.trim()} onClick={() => void run({ command: 'session.vote', payload: { text: vote } })}>
                      {voteAction.label}
                    </Button>
                  </div>
                )}
                {(host.isListening || host.dictationProcessing || host.isSpeaking) && (
                  <VoiceWindow
                    listening={host.isListening}
                    processing={host.dictationProcessing ?? false}
                    speaking={host.isSpeaking}
                    text={host.dictationPartial ?? ''}
                    level={host.dictationLevel ?? 0}
                    onToggle={() => void run({ command: 'voice.toggle', payload: {} })}
                    onCancel={() => void run({ command: 'voice.cancel', payload: {} })}
                    onStopReading={() => void run({ command: 'voice.stop-reading', payload: {} })}
                  />
                )}
                {host.dictationHint && !host.isListening && !host.dictationProcessing && <p role="status" className="feedback">{host.dictationHint}</p>}
                {host.inputText && host.inputText !== dictationUsed && (
                  <Button variant="secondary" size="sm" onClick={() => {
                    setDraft(old => old ? old.trimEnd() + ' ' + host.inputText : host.inputText)
                    setDictationUsed(host.inputText)
                  }}>填入听写结果</Button>
                )}
              </div>
              <div data-testid="composer" className="composer">
                <Textarea
                  className="composer-input"
                  aria-label="主持输入"
                  placeholder="输入主持内容，或向助手提问…"
                  value={draft}
                  rows={2}
                  onChange={e => setDraft(e.target.value)}
                  onKeyDown={key}
                  onCompositionStart={() => { composing.current = true }}
                  onCompositionEnd={() => { composing.current = false }}
                />
                <div data-testid="composer-toolbar" className="composer-toolbar">
                  <Button
                    variant={host.isListening ? 'secondary' : 'ghost'}
                    size="icon"
                    aria-label={host.isListening ? '停止录音' : (host.isSpeaking ? '打断播报并语音输入' : '语音输入')}
                    title={host.isListening ? '停止录音' : (host.isSpeaking ? '说话打断播报' : '语音输入')}
                    disabled={!host.dictationAvailable}
                    onClick={() => void handleVoiceToggle()}
                  >
                    {host.isListening ? <Square size={16} /> : <Mic size={16} />}
                  </Button>
                  {host.isListening && <Button variant="ghost" size="sm" onClick={() => void run({ command: 'voice.cancel', payload: {} })}>取消</Button>}
                  {host.isSpeaking && <Button variant="ghost" size="sm" onClick={() => void run({ command: 'voice.stop-reading', payload: {} })}><Volume2 size={14} />停止朗读</Button>}
                  <span className="composer-spacer" />
                  <div className="composer-model-controls">
                    <Choice
                      label="主持模型"
                      value={model || 'none'}
                      onChange={v => { setModelOverride(v); setEffort('default') }}
                      options={[{ value: 'none', label: '未选择模型' }, ...candidates.map(m => ({ value: m.id, label: cleanModelLabel(m.label) }))]}
                    />
                    <Choice
                      label="思考强度"
                      value={selectedEffort}
                      onChange={v => setEffort(v as typeof effort)}
                      options={[
                        { value: 'default', label: 'CLI 默认' },
                        { value: 'low', label: '快速', disabled: !supported.includes('low') },
                        { value: 'medium', label: '均衡', disabled: !supported.includes('medium') },
                        { value: 'high', label: '深度', disabled: !supported.includes('high') },
                        { value: 'xhigh', label: '极深', disabled: !supported.includes('xhigh') }
                      ]}
                    />
                  </div>
                  {host.isBusy ? (
                    <Button size="icon" aria-label="停止" onClick={() => void run({ command: 'host.stop', payload: {} })}>
                      <Square size={16} fill="currentColor" />
                    </Button>
                  ) : (
                    <Button size="icon" aria-label="发送" disabled={!canSend || model === 'none'} onClick={() => void send()}>
                      <ArrowUp size={20} />
                    </Button>
                  )}
                </div>
              </div>
              <p className="composer-hint">Enter 发送 · Shift + Enter 换行</p>
            </div>
          </>
        )}
      </section>
      {!narrow && monitorOpen && <aside className="monitor-sidebar"><header className="monitor-header"><PanelRight size={16} />实时监看<span className="monitor-live">只读</span></header><Monitor state={state} run={run} /></aside>}
      {narrow && drawer && (
        <Sheet title={drawer === 'flow' ? '会话流程' : '实时监看'} onClose={() => setDrawer(null)} returnFocus={trigger}>
          {drawer === 'flow' ? <Flow state={state} /> : <Monitor state={state} run={run} />}
        </Sheet>
      )}
    </div>
  )
}

function toPreviewArgs(preview: PcLibraryPreview) {
  return {
    project: {
      id: preview.key.packageId,
      title: preview.title,
      detail: `${preview.playerCount} 人 · ${preview.materialCount} 项材料`,
      status: (preview.canStart ? '已准备' : '待检查') as '已准备' | '待检查',
      date: preview.key.packageVersion
    },
    preview: {
      playerCount: preview.playerCount,
      materialCount: preview.materialCount,
      synopsis: preview.synopsis ?? undefined,
      roles: preview.roles.map((r, i) => ({ id: `${i}-${r.name}`, name: r.name, description: r.description ?? undefined, imageUrl: undefined })),
      phases: preview.phases.map((p, i) => ({ id: `${i}-${p.title}`, title: p.title }))
    }
  }
}

function ProductionLibrary({ adapter, run }: { adapter: WebView2Adapter; run: Run }) {
  const [rows, setRows] = useState<readonly PcLibraryRow[]>([])
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<PcLibraryRow | null>(null)
  const [previewCache, setPreviewCache] = useState<Record<string, PcLibraryPreview>>({})
  const [error, setError] = useState('')
  const [modal, setModal] = useState(false)
  const [tab, setTab] = useState<PreviewTab>('overview')
  const [refresh, setRefresh] = useState(0)
  const narrow = useSyncExternalStore(subscribeLib, narrowLib, () => false)
  const trigger = useRef<HTMLElement | null>(null)

  useEffect(() => {
    let live = true
    const load = (attempt = 0) => {
      void adapter.listLibrary().then(r => { if (live) setRows(r) }).catch((err: unknown) => {
        if (!live) return
        const msg = err instanceof Error ? err.message : ''
        if ((msg === 'context-changed' || msg === 'host-rejected') && attempt < 3) {
          setTimeout(() => { if (live) load(attempt + 1) }, 40)
          return
        }
        setError('目录读取失败，请刷新。')
      })
    }
    load()
    return () => { live = false }
  }, [adapter, refresh])

  const selectedKey = selected ? JSON.stringify(selected.key) : ''
  const preview = selectedKey ? previewCache[selectedKey] ?? null : null

  useEffect(() => {
    if (!selected) return
    const keyStr = JSON.stringify(selected.key)
    let live = true
    const loadPreview = (attempt = 0) => {
      void adapter.previewLibrary(selected.key)
        .then(p => { if (live) setPreviewCache(prev => ({ ...prev, [keyStr]: p })) })
        .catch((err: unknown) => {
          if (!live) return
          const msg = err instanceof Error ? err.message : ''
          if ((msg === 'context-changed' || msg === 'host-rejected') && attempt < 3) {
            setTimeout(() => { if (live) loadPreview(attempt + 1) }, 40)
            return
          }
          setError('预览读取失败，请重新选择。')
        })
    }
    loadPreview()
    return () => { live = false }
  }, [adapter, selected, refresh])

  const filtered = rows.filter(r => r.title.toLowerCase().includes(search.toLowerCase()))
  const previewArgs = preview ? toPreviewArgs(preview) : null

  return (
    <div className="library-page">
      <header className="library-heading">
        <div className="page-heading">
          <span className="eyebrow">项目工作区</span>
          <h1>剧本库</h1>
          <p>选择已导入的剧本，先查看获准公开的信息。</p>
        </div>
        <Button onClick={() => void run({ command: 'wizard.open', payload: {} })}><Plus size={17} />导入</Button>
      </header>
      <div className="library-tools">
        <div className="search-field">
          <Search size={17} />
          <Input type="search" aria-label="搜索剧本" placeholder="搜索剧本…" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <Button variant="outline" onClick={() => { setError(''); setPreviewCache({}); setSelected(null); setRefresh(n => n + 1) }}>
          <RotateCw size={15} />刷新
        </Button>
        <span className="muted">{filtered.length} 个剧本</span>
        {narrow && selected && <Button variant="outline" onClick={e => { trigger.current = e.currentTarget; setModal(true) }}>预览选中剧本</Button>}
        {error && <span role="alert" className="error-text">{error}</span>}
      </div>
      <div className="library-grid">
        <section className="project-list" aria-label="项目列表">
          {filtered.length === 0 ? (
            <div className="library-empty">
              <FolderOpen size={34} />
              <h2>{search ? '没有匹配的剧本' : '暂无已注册剧本'}</h2>
              <p>{search ? '清除搜索关键字，或导入一本新剧本。' : '点击右上角「导入」添加剧本。'}</p>
              {search && <Button variant="outline" onClick={() => setSearch('')}>清除筛选</Button>}
            </div>
          ) : filtered.map(r => {
            const key = JSON.stringify(r.key)
            const isSelected = selectedKey === key
            return (
              <button
                type="button"
                key={key}
                className={'project-row ' + (isSelected ? 'selected' : '')}
                aria-pressed={isSelected}
                onClick={e => {
                  setError('')
                  if (!isSelected) setTab('overview')
                  setSelected({ ...r })
                  if (narrow) { trigger.current = e.currentTarget; setModal(true) }
                }}
              >
                <span className="project-icon"><BookOpen size={23} /></span>
                <span className="project-text">
                  <strong>{r.title}</strong>
                  <span>{r.playerCount} 人剧本</span>
                </span>
                <span className="project-status">
                  <Status tone={r.canStart ? 'success' : 'warning'}>{r.canStart ? '已准备' : '待复核'}</Status>
                  <span>{r.key.packageVersion}</span>
                </span>
              </button>
            )
          })}
        </section>
        {!narrow && selected && (
          <aside className="project-detail preview-panel">
            <div className="preview-panel-header">
              <span>剧本预览</span>
              <Button variant="ghost" size="sm" onClick={e => { trigger.current = e.currentTarget; setModal(true) }}>
                <Maximize2 size={15} />完整预览
              </Button>
            </div>
            {!modal && (previewArgs ? (
              <LibraryPreview
                key={selectedKey}
                project={previewArgs.project}
                preview={previewArgs.preview}
                sourceLabel="本机剧本库"
                safetyLabel="无剧透预览 · 只读公开信息"
                tab={tab}
                onTab={setTab}
                onOpen={() => void run({ command: 'library.open', payload: selected.key })}
              />
            ) : <p className="muted">正在读取预览…</p>)}
          </aside>
        )}
      </div>
      {selected && modal && (
        narrow ? (
          <PrimitiveSheet open onOpenChange={setModal}>
            <SheetContent className="sheet library-preview-sheet" showCloseButton={false} onCloseAutoFocus={e => { e.preventDefault(); trigger.current?.focus() }}>
              <header className="sheet-header">
                <SheetTitle>剧本预览</SheetTitle>
                <SheetClose asChild><Button variant="ghost" size="icon" aria-label="关闭预览"><X size={18} /></Button></SheetClose>
              </header>
              <SheetDescription className="sr-only">只读剧本预览</SheetDescription>
              {previewArgs ? (
                <LibraryPreview
                  key={selectedKey}
                  project={previewArgs.project}
                  preview={previewArgs.preview}
                  sourceLabel="本机剧本库"
                  safetyLabel="无剧透预览 · 只读公开信息"
                  tab={tab}
                  onTab={setTab}
                  onOpen={() => void run({ command: 'library.open', payload: selected.key })}
                />
              ) : <p className="muted">正在读取预览…</p>}
            </SheetContent>
          </PrimitiveSheet>
        ) : (
          <Dialog open onOpenChange={setModal}>
            <DialogContent className="library-preview-dialog" showCloseButton={false} onCloseAutoFocus={e => { e.preventDefault(); trigger.current?.focus() }}>
              <header className="sheet-header">
                <DialogTitle>完整预览</DialogTitle>
                <DialogClose asChild><Button variant="ghost" size="icon" aria-label="关闭预览"><X size={18} /></Button></DialogClose>
              </header>
              <DialogDescription className="sr-only">只读剧本预览</DialogDescription>
              {previewArgs ? (
                <LibraryPreview
                  key={selectedKey}
                  project={previewArgs.project}
                  preview={previewArgs.preview}
                  sourceLabel="本机剧本库"
                  safetyLabel="无剧透预览 · 只读公开信息"
                  tab={tab}
                  onTab={setTab}
                  onOpen={() => void run({ command: 'library.open', payload: selected.key })}
                />
              ) : <p className="muted">正在读取预览…</p>}
            </DialogContent>
          </Dialog>
        )
      )}
    </div>
  )
}

const settingGroups = ['模型与 CLI', '语音与主持', '外观与显示', '平板连接'] as const
type SettingGroup = typeof settingGroups[number]

function ProductionSettings({ state, run }: { state: PcShellSnapshot; run: Run }) {
  const s = state.setup
  const [group, setGroup] = useState<SettingGroup>('模型与 CLI')
  const narrow = useSyncExternalStore(subscribeLib, narrowLib, () => false)
  const [value, setValue] = useState<PcSettingsInput>({
    modelId: s.modelId, voiceId: s.voiceId, autoRead: s.autoRead, lightTheme: s.lightTheme,
    zoom: s.zoom, contextTokens: s.contextTokens, chatWidth: s.chatWidth ?? 'Standard'
  })
  const update = <K extends keyof PcSettingsInput,>(k: K, v: PcSettingsInput[K]) => setValue(old => ({ ...old, [k]: v }))
  function save(e: FormEvent) { e.preventDefault(); void run({ command: 'settings.save', payload: value }) }

  return (
    <form className="production-settings" style={{ height: '100%', overflow: 'hidden' }} onSubmit={save}>
      <Tabs className="settings-layout" orientation={narrow ? 'horizontal' : 'vertical'} value={group} onValueChange={v => setGroup(v as SettingGroup)}>
        <aside className="settings-nav">
          <h2>设置</h2>
          <TabsList aria-label="设置分类" className="settings-tab-list">
            {settingGroups.map((g, i) => {
              const Icon = [Settings2, Volume2, MonitorIcon, Wifi][i]
              return <TabsTrigger key={g} value={g} className="settings-tab"><Icon size={16} />{g}</TabsTrigger>
            })}
          </TabsList>
        </aside>
        <TabsContent value={group} className="settings-main">
          <div className="settings-body">
            <header className="page-heading">
              <span className="eyebrow">偏好设置</span>
              <h1>{group}</h1>
              <p>实际本机配置 · 点击「保存设置」后写入宿主生效。</p>
            </header>
            {group === '模型与 CLI' && (
              <>
                <h3 className="section-heading">模型通道</h3>
                <SettingRow id="actual-model" title="模型选择" description="选定后可通过右侧「刷新模型」探测本机 CLI 实际可用性。">
                  <Choice id="actual-model" label="模型选择" value={value.modelId || 'none'} onChange={v => update('modelId', v)} options={[{ value: 'none', label: '未选择' }, ...s.models.filter(m => m.availability !== 'Unavailable').map(m => ({ value: m.id, label: cleanModelLabel(m.label) }))]} />
                </SettingRow>
                <SettingRow id="actual-connection" title="CLI 检测" description="探测本机已安装 CLI 的真实能力。">
                  <Button type="button" variant="outline" disabled={s.busy || s.discovering} onClick={() => void run({ command: 'settings.refresh-models', payload: {} })}>刷新模型</Button>
                </SettingRow>
                <SettingRow id="actual-context" title="上下文长度" description="单局对话与参考资料上下文令牌上限。">
                  <Input id="actual-context" type="number" min={8192} max={2000000} value={value.contextTokens} onChange={e => update('contextTokens', Number(e.target.value))} />
                </SettingRow>
                <h3 className="section-heading">解析工具与诊断</h3>
                <SettingRow id="actual-mineru" title="文档工具路径" description={s.mineruExecutable || '未指定'}>
                  <div className="production-action-strip">
                    <Button type="button" variant="outline" disabled={s.busy} onClick={() => void run({ command: 'settings.pick-mineru', payload: {} })}>选择文件</Button>
                    <Button type="button" variant="ghost" disabled={s.busy} onClick={() => void run({ command: 'settings.clear-mineru', payload: {} })}>清空</Button>
                  </div>
                </SettingRow>
                <SettingRow id="actual-ocr" title="备用 OCR 解释器" description={s.ocrPythonPath || '使用系统默认'}>
                  <div className="production-action-strip">
                    <Button type="button" variant="outline" disabled={s.busy} onClick={() => void run({ command: 'settings.pick-ocr', payload: {} })}>选择文件</Button>
                    <Button type="button" variant="ghost" disabled={s.busy} onClick={() => void run({ command: 'settings.clear-ocr', payload: {} })}>清空</Button>
                  </div>
                </SettingRow>
                <SettingRow id="actual-export" title="诊断日志" description="仅导出到本机，需原生确认。">
                  <Button type="button" variant="outline" disabled={!s.canExportLogs || s.busy} onClick={() => void run({ command: 'settings.export-logs', payload: {} })}>导出日志</Button>
                </SettingRow>
              </>
            )}
            {group === '语音与主持' && (
              <>
                <h3 className="section-heading">语音合成与朗读</h3>
                <SettingRow id="actual-voice" title="朗读音色" description="选择主持朗读使用的本地或在线音色。">
                  <Choice id="actual-voice" label="朗读音色" value={value.voiceId || 'none'} onChange={v => update('voiceId', v)} options={[{ value: 'none', label: '未选择' }, ...s.voices.map(v => ({ value: v.id, label: v.label }))]} />
                </SettingRow>
                <SettingRow id="actual-voice-tools" title="音色检测与试听" description="检查本机语音依赖或试听当前音色。">
                  <div className="production-action-strip">
                    <Button type="button" variant="outline" disabled={s.busy} onClick={() => void run({ command: 'settings.check-voices', payload: {} })}>重新检测</Button>
                    <Button type="button" variant="outline" disabled={s.busy || !value.voiceId || value.voiceId === 'none'} onClick={() => void run({ command: 'settings.preview-selected-voice', payload: { text: value.voiceId } })}>试听</Button>
                  </div>
                </SettingRow>
                <SettingRow id="actual-autoread" title="自动朗读" description="助手回复生成时自动流式朗读。">
                  <Toggle id="actual-autoread" label="自动朗读" checked={value.autoRead} onChange={v => update('autoRead', v)} />
                </SettingRow>
                <h3 className="section-heading">固定提示词（只读）</h3>
                <details style={{ marginTop: 12 }}>
                  <summary>查看固定提示词</summary>
                  <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
                    <Textarea aria-label="主持固定提示词" readOnly rows={4} value={s.hostPrompt ?? ''} />
                    <Textarea aria-label="流程起草提示词" readOnly rows={4} value={s.flowPrompt ?? ''} />
                  </div>
                </details>
              </>
            )}
            {group === '外观与显示' && (
              <>
                <h3 className="section-heading">主题与版式</h3>
                <SettingRow id="actual-theme" title="浅色主题" description="在浅色纸面与深色夜间工作区之间切换。">
                  <Toggle id="actual-theme" label="浅色主题" checked={value.lightTheme} onChange={v => update('lightTheme', v)} />
                </SettingRow>
                <SettingRow id="actual-zoom" title="界面缩放" description="调整 WebView2 缩放倍率。">
                  <Choice id="actual-zoom" label="界面缩放" value={String(value.zoom)} onChange={v => update('zoom', Number(v))} options={[0.8, 1, 1.25, 1.5, 2].map(v => ({ value: String(v), label: Math.round(v * 100) + '%' }))} />
                </SettingRow>
                <SettingRow id="actual-chat-width" title="对话宽度" description="控制主持工作台中心阅读列最大宽度。">
                  <Choice id="actual-chat-width" label="对话宽度" value={value.chatWidth ?? 'Standard'} onChange={v => update('chatWidth', v as PcSettingsInput['chatWidth'])} options={[{ value: 'Standard', label: '标准' }, { value: 'Wide', label: '宽' }, { value: 'Full', label: '满宽' }]} />
                </SettingRow>
              </>
            )}
            {group === '平板连接' && (
              <>
                <h3 className="section-heading">局域网连接服务</h3>
                <SettingRow id="actual-tablet" title="平板连接" description="控制局域网平板同步服务的启停。">
                  <Button type="button" variant="outline" disabled={!state.tablet} onClick={() => void run({ command: 'tablet.toggle', payload: {} })}>
                    {state.tablet?.running ? '关闭服务' : '开启服务'}
                  </Button>
                </SettingRow>
                {state.tablet?.running && (
                  <>
                    <SettingRow id="actual-address" title="局域网地址" description="切换提供给平板连接的本机网卡地址。">
                      <Choice label="局域网地址" value={state.tablet.selectedAddress ?? state.tablet.localUrl} options={state.tablet.addresses ?? [state.tablet.localUrl]} onChange={v => {
                        const row = state.tablet?.addresses?.indexOf(v) ?? -1
                        if (row >= 0) void run({ command: 'tablet.edit', payload: { operation: 'address', row, column: 0, desired: true } })
                      }} />
                    </SettingRow>
                    <SettingRow id="actual-tablet-actions" title="快速打开" description={state.tablet.localUrl}>
                      <div className="production-action-strip">
                        <Button type="button" variant="outline" onClick={() => void run({ command: 'tablet.copy', payload: {} })}>复制连接</Button>
                        <Button type="button" variant="outline" onClick={() => void run({ command: 'tablet.open', payload: {} })}>打开连接</Button>
                      </div>
                    </SettingRow>
                    <TabletGrants state={state} run={run} />
                  </>
                )}
              </>
            )}
          </div>
        </TabsContent>
        <footer className="settings-footer">
          <span role="status" className="muted">{s.status}</span>
          <Button type="submit" disabled={s.busy || !value.modelId || value.modelId === 'none' || !value.voiceId || value.voiceId === 'none'}>保存设置</Button>
        </footer>
      </Tabs>
    </form>
  )
}

const wizardSteps = ['选择目录', '识别资料', '提取文本', '核对流程', '完成导入']
const wizardStepKeys = ['Folder', 'Groups', 'Extracting', 'Flow', 'Done']

function ProductionWizard({ state, run }: { state: PcShellSnapshot; run: Run }) {
  const w = state.wizard
  if (!w) return <p role="alert" className="production-error">导入服务未连接。</p>
  function edit(operation: PcWizardEdit['operation'], value: string, row = 0, column = 0, cell = 0) {
    void run({ command: 'wizard.edit', payload: { operation, value, row, column, cell } })
  }
  const disabled = w.busy
  const activeIdx = Math.max(0, wizardStepKeys.indexOf(w.step))
  return (
    <div className="wizard-page">
      <header className="wizard-header">
        <div className="page-heading">
          <span className="eyebrow">项目工作区 / 导入</span>
          <h1>导入向导</h1>
          <p>{w.label}</p>
        </div>
        <Button variant="ghost" onClick={() => void run({ command: 'wizard.cancel', payload: {} })}>取消导入</Button>
      </header>
      <div className="wizard-layout">
        <nav className="wizard-steps" aria-label="导入步骤">
          {wizardSteps.map((s, i) => (
            <div key={s} className={'wizard-step ' + (i === activeIdx ? 'active' : '')} aria-current={i === activeIdx ? 'step' : undefined}>
              <span>{i < activeIdx ? <Check size={15} /> : String(i + 1).padStart(2, '0')}</span>
              <div>{s}</div>
            </div>
          ))}
        </nav>
        <section className="wizard-main">
          <div className="wizard-area production-wizard-edit">
            <div className="wizard-checks">
              <Status tone="neutral">{w.progress || w.label}</Status>
              <p role="status">{w.status}</p>
              {w.readiness && <p>{w.readiness}</p>}
            </div>
            {w.step === 'Folder' && (
              <fieldset disabled={disabled}>
                <label>名称<Input key={w.title} defaultValue={w.title} maxLength={256} onBlur={e => { if (e.target.value !== w.title) edit('title', e.target.value) }} /></label>
                <label>人数<select aria-label="人数" value={String(w.playerCount)} onChange={e => edit('players', e.target.value)}>{[4, 5, 6].map(n => <option key={n}>{n}</option>)}</select></label>
              </fieldset>
            )}
            {w.step === 'Groups' && (
              <fieldset disabled={disabled}>
                {w.groups.map((g, i) => (
                  <label key={i}>{g.name} · {g.pageCount} 页
                    <select aria-label={'分类 ' + (i + 1)} value={g.kind} onChange={e => edit('group-kind', e.target.value, i)}>
                      {(g.options ?? []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </label>
                ))}
              </fieldset>
            )}
            {w.step === 'Flow' && (
              <fieldset disabled={disabled}>
                {w.hasBlankFiles && <label><input type="checkbox" checked={w.blankFilesConfirmed ?? false} onChange={e => edit('blank-confirm', String(e.target.checked))} />确认未识别文件为空白或插图</label>}
                {(w.layers ?? []).map((p, i) => (
                  <label key={i}>{p.label}<select aria-label={'分层 ' + (i + 1)} value={p.value} onChange={e => edit('layer', e.target.value, i)}>{p.options.map(o => <option key={o}>{o}</option>)}</select></label>
                ))}
                <details><summary>起草依据页</summary>{(w.draftPages ?? []).map((p, i) => <label key={i}><input type="checkbox" checked={p.checked} onChange={e => edit('draft-page', String(e.target.checked), i)} />{p.label}</label>)}</details>
                {w.flow.map((step, i) => (
                  <section className="production-wizard-row" key={i}>
                    <label>环节 {i + 1} 标题<Input key={step.title} defaultValue={step.editable ? step.title : ''} maxLength={256} onBlur={e => { if (e.target.value !== (step.editable ? step.title : '')) edit('flow-title', e.target.value, i) }} /></label>
                    <label>类别<select value={step.kind} onChange={e => edit('flow-kind', e.target.value, i)}>{(step.options ?? []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
                    {!step.editable && <p role="alert">{step.hint}</p>}
                    <label>提示<Textarea key={step.hint} defaultValue={step.editable ? step.hint : ''} maxLength={4096} onBlur={e => { if (e.target.value !== (step.editable ? step.hint : '')) edit('flow-hint', e.target.value, i) }} /></label>
                    {step.conditionsRemoved && <p role="alert">条件需要重新确认</p>}
                    <label>条件（每行一条）<Textarea key={step.conditions} defaultValue={step.conditions ?? ''} maxLength={4096} onBlur={e => { if (e.target.value !== (step.conditions ?? '')) edit('flow-conditions', e.target.value, i) }} /></label>
                    {(step.materials ?? []).map((m, j) => <label key={j}><input type="checkbox" checked={m.checked} onChange={e => edit('flow-material', String(e.target.checked), i, j)} />{m.label}</label>)}
                    <div className="production-action-strip">
                      <Button type="button" variant="outline" disabled={i === 0} onClick={() => edit('flow-move', 'up', i)}>上移</Button>
                      <Button type="button" variant="outline" disabled={i === w.flow.length - 1} onClick={() => edit('flow-move', 'down', i)}>下移</Button>
                      <Button type="button" variant="outline" disabled={!step.canDelete} onClick={() => edit('flow-delete', '', i)}>删除环节</Button>
                    </div>
                  </section>
                ))}
              </fieldset>
            )}
            {w.step === 'Done' && (
              <fieldset disabled={disabled}>
                {(w.cards ?? []).map((g, i) => (
                  <section className="production-wizard-row" key={i}>
                    <h3>{g.name}</h3>
                    <label><input type="checkbox" checked={g.requiresGrant} onChange={e => edit('card-grant', String(e.target.checked), i)} />按角色领取</label>
                    <label><input type="checkbox" checked={g.flipped} onChange={e => edit('card-flip', String(e.target.checked), i)} />翻转版面</label>
                    {g.sheets.map((s, j) => (
                      <section className="production-wizard-row" key={j}>
                        <h4>{s.name}</h4>
                        <label>行数<select value={s.rows} onChange={e => edit('card-rows', e.target.value, i, j)}>{Array.from({ length: 8 }, (_, n) => <option key={n}>{n + 1}</option>)}</select></label>
                        <label>列数<select value={s.columns} onChange={e => edit('card-columns', e.target.value, i, j)}>{Array.from({ length: 8 }, (_, n) => <option key={n}>{n + 1}</option>)}</select></label>
                        {s.hasFace && <label><input type="checkbox" checked={s.mirrored} onChange={e => edit('card-mirror', String(e.target.checked), i, j)} />左右镜像</label>}
                        {s.cells.map((c, k) => (
                          <div key={k} className="production-action-strip">
                            <label><input type="checkbox" checked={c.present} onChange={e => edit('card-present', String(e.target.checked), i, j, k)} />{c.label}</label>
                            {g.requiresGrant && c.present && (
                              <select aria-label={'领取者 ' + c.label} value={c.recipient} onChange={e => edit('card-recipient', e.target.value, i, j, k)}>
                                {g.roles.map(role => <option key={role}>{role}</option>)}
                              </select>
                            )}
                          </div>
                        ))}
                      </section>
                    ))}
                  </section>
                ))}
              </fieldset>
            )}
          </div>
        </section>
      </div>
      <footer className="wizard-footer production-wizard-footer">
        <ActionButtons actions={w.actions} run={run} />
      </footer>
    </div>
  )
}

export function ProductionShell({ adapter }: { adapter: WebView2Adapter }) {
  const state = useSyncExternalStore(adapter.subscribeShell, adapter.getShellState, adapter.getShellState)
  const [error, setError] = useState('')
  const [optimisticPage, setOptimisticPage] = useState<PcShellSnapshot['page'] | null>(null)
  const [optimisticLight, setOptimisticLight] = useState<boolean | null>(null)
  const prevHostPage = useRef<PcShellSnapshot['page'] | null>(null)

  useEffect(() => {
    void adapter.readShellState().catch(() => {})
    return () => adapter.dispose()
  }, [adapter])

  useEffect(() => {
    if (!state) return
    if (optimisticPage && (state.page === optimisticPage || (prevHostPage.current !== null && state.page !== prevHostPage.current && state.page === 'wizard'))) {
      setOptimisticPage(null)
    }
    prevHostPage.current = state.page
    if (optimisticLight !== null && state.setup.lightTheme === optimisticLight) {
      setOptimisticLight(null)
    }
  }, [state, optimisticPage, optimisticLight])

  const effectivePage = optimisticPage ?? state?.page ?? 'library'
  const effectiveLight = optimisticLight ?? state?.setup.lightTheme ?? false

  useEffect(() => {
    if (state) document.documentElement.dataset.theme = effectiveLight ? 'light' : 'dark'
  }, [state, effectiveLight])

  const run: Run = async request => {
    setError('')
    try { await adapter.command(request); return true }
    catch { setError('命令未确认，请核对当前宿主状态后重试。'); return false }
  }

  function handleHeaderMouseDown(e: MouseEvent<HTMLElement>) {
    if (e.button !== 0) return
    if ((e.target as HTMLElement).closest('button, a, input, select, textarea, [role="button"]')) return
    void run({ command: 'window.drag', payload: {} })
  }
  function handleHeaderDoubleClick(e: MouseEvent<HTMLElement>) {
    if ((e.target as HTMLElement).closest('button, a, input, select, textarea, [role="button"]')) return
    void run({ command: 'window.maximize', payload: {} })
  }
  function navigate(id: 'library' | 'host' | 'settings') {
    setOptimisticPage(id)
    void run({ command: ('nav.' + id) as 'nav.library' | 'nav.host' | 'nav.settings', payload: {} })
  }
  function toggleTheme() {
    if (!state) return
    const next = !effectiveLight
    setOptimisticLight(next)
    const s = state.setup
    void run({
      command: 'settings.save',
      payload: {
        modelId: s.modelId, voiceId: s.voiceId, autoRead: s.autoRead, lightTheme: next,
        zoom: s.zoom, contextTokens: s.contextTokens, chatWidth: s.chatWidth ?? 'Standard'
      }
    })
  }

  if (!state) return <div className="app-shell"><p role="status" style={{ padding: 24 }}>正在连接真实 Windows 宿主…</p></div>

  return (
    <TooltipProvider>
      <div className="app-shell" data-testid="production-app" data-theme={effectiveLight ? 'light' : 'dark'}>
        <header className="app-bar" onMouseDown={handleHeaderMouseDown} onDoubleClick={handleHeaderDoubleClick}>
          <div className="brand">
            <img className="brand-mark" src={logoUrl} alt="绘合 Paletale" />
            <span className="brand-text">绘合 <span>Paletale</span></span>
          </div>
          <nav className="app-nav" aria-label="主导航">
            {([{ id: 'library', label: '剧本库', Icon: BookOpen }, { id: 'host', label: '主持台', Icon: MessageSquare }, { id: 'settings', label: '设置', Icon: SettingsIcon }] as const).map(({ id, label, Icon }) => (
              <Button
                key={id}
                variant={effectivePage === id || (effectivePage === 'wizard' && id === 'library') ? 'secondary' : 'ghost'}
                className="nav-button"
                aria-current={effectivePage === id ? 'page' : undefined}
                onClick={() => navigate(id)}
              >
                <Icon size={16} /><span>{label}</span>
              </Button>
            ))}
          </nav>
          <div className="app-actions">
            <span className="prototype-tag">本机工作区</span>
            <Hint label="切换主题">
              <Button variant="ghost" size="icon" aria-label="切换主题" onClick={toggleTheme}>
                {effectiveLight ? <Moon size={16} /> : <Sun size={16} />}
              </Button>
            </Hint>
            <div className="window-controls">
              <Button variant="ghost" size="icon" aria-label="最小化" onClick={() => void run({ command: 'window.minimize', payload: {} })}><Minus size={15} /></Button>
              <Button variant="ghost" size="icon" aria-label="最大化或还原" onClick={() => void run({ command: 'window.maximize', payload: {} })}><Square size={13} /></Button>
              <Button variant="ghost" size="icon" className="window-close" aria-label="关闭" onClick={() => void run({ command: 'window.close', payload: {} })}><X size={15} /></Button>
            </div>
          </div>
        </header>
        {error && <p className="production-error" role="alert">{error}</p>}
        <main className="app-main">
          {effectivePage === 'host' ? <ProductionHost key={state.session.sessionId ?? 'empty'} state={state} run={run} />
            : effectivePage === 'settings' ? <ProductionSettings state={state} run={run} />
              : effectivePage === 'wizard' ? <ProductionWizard state={state} run={run} />
                : <ProductionLibrary adapter={adapter} run={run} />}
        </main>
      </div>
    </TooltipProvider>
  )
}
