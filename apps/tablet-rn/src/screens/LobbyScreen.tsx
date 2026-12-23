import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AdminActionContext, PackageSummary } from '../data/models';
import { publicCoverRoute } from '../data/publicStoryCover';
import { playSfx } from '../utils/sfx';
import { offsetOf, Shelf, type ShelfBook } from '../v3/Lobby';
import { usePublicStoryCovers } from './usePublicStoryCovers';
import { useWaitingExtras } from './useWaitingExtras';
import { V2Screen } from './V2Screen';

const NONE: PackageSummary[] = [];
const playersOf = (p: PackageSummary) => p.playerCount || p.roles?.length || 0;

export function LobbyScreen() {
  const { app, controls, bar, onGames, layers } = useWaitingExtras();
  const [view, setView] = useState<{ host?: string; generation: number; instance?: string; packages: PackageSummary[] } | null>(null);
  const api = app.api;
  // 断线重连会换一条新连接，认电脑只认地址，读到的书才不会丢
  const host = api?.base;
  const { generation, sessionId } = app.catalog;
  const instance = app.catalog.taskIdentity?.instanceId;
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tip, setTip] = useState('');
  const [selected, setSelected] = useState(false);
  // 定下来到进等待页之间代次会先变，这时书架照旧，不闪空
  const current = view?.host === host && ((view?.generation === generation && view?.instance === instance) || busy || selected);
  const all = view && current ? view.packages : NONE;
  const shown = view && current ? view.generation : generation;
  const [size, setSize] = useState<number | null>(null);
  const sizes = useMemo(() => [...new Set(all.map(playersOf))].filter(n => n > 0).sort((a, b) => a - b), [all]);
  const packages = useMemo(() => (size && sizes.includes(size) ? all.filter(p => playersOf(p) === size) : all), [all, size, sizes]);
  const [wanted, setIndex] = useState(0);
  const index = Math.max(0, Math.min(packages.length - 1, wanted));
  const action = useRef<{ id: string; ctx: AdminActionContext } | null>(null);
  const opening = useRef(false);
  const epoch = useRef({ value: 0 });
  // 只取看得见的和左右下一本，轮到了才显示，旧位置晚到的图不会串
  const near = packages.filter((_, n) => Math.abs(offsetOf(n, index, packages.length)) <= 2);
  const live = usePublicStoryCovers(app.online ? api : null, shown,
    'lobby:' + JSON.stringify([instance, sessionId]), near.map(book => ({route: book.publicCoverUrl, packageId: book.id})));
  const [kept, setKept] = useState(live);
  if (app.online && kept !== live) setKept(live);
  const images = app.online ? live : kept;
  const books = useMemo(() => packages.map((p): ShelfBook => {
    const route = publicCoverRoute(p.publicCoverUrl, shown, p.id);
    return {
      id: p.id, title: p.title, players: playersOf(p), minutes: p.durationMinutes || undefined, synopsis: p.synopsis || undefined,
      cover: (route && images.get(route)) || null, roles: (p.roles ?? []).map(r => ({ name: r.name, intro: r.description })),
    };
  }), [packages, shown, images]);

  async function refresh(initial = false) {
    if (!initial && (loading || busy)) return;
    const token = ++epoch.current.value;
    const api = app.api;
    const generation = app.catalog.generation;
    setLoading(true);
    setUnavailable(false);
    setTip('');
    if (!initial) playSfx('tap');
    try {
      const list = await app.fetchPackages(true);
      if (token !== epoch.current.value || api !== app.api || generation !== app.catalog.generation ||
          instance !== app.catalog.taskIdentity?.instanceId) return;
      setView({host: api?.base, generation, instance, packages: list});
      if (!initial) playSfx('land');
    } catch {
      if (token === epoch.current.value) {
        setUnavailable(true);
        if (all.length) setTip('书架没读出来，再试一次');
      }
    } finally {
      if (token === epoch.current.value) setLoading(false);
    }
  }
  useEffect(() => {
    if (opening.current || !app.online) return;
    const epochState = epoch.current;
    void refresh(true);
    return () => { ++epochState.value; action.current = null; };
    // 不因画面重渲染重复读库；换主机或目录代次后重新确认。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app, api, generation, instance, app.online]);

  const open = async (book: ShelfBook) => {
    const held = action.current;
    action.current = null;
    if (opening.current || selected || controls.settings.visible) return;
    if (!app.isAdmin) {
      setTip('只有管理员能定剧本');
      return;
    }
    if (held && held.id !== book.id) {
      setTip('刚换了一本，看清楚再按');
      return;
    }
    if (!packages.some(p => p.id === book.id) && !app.showDemoMode) {
      setTip('书架刚更新过，再选一次');
      return;
    }
    if (app.showDemoMode) { setSelected(true); return; }
    if (!app.online || !app.api) {
      setTip('和电脑断开了，连上再定');
      return;
    }
    if (app.stage !== 'lobby' && app.stage !== 'waitingStory') {
      setTip('电脑上刚换了状态，等一下');
      return;
    }
    const ctx = app.adminActionContext();
    const token = epoch.current;
    opening.current = true;
    setBusy(true);
    setTip('');
    try {
      const result = await app.adminAction('open', book.id, ctx);
      if (token !== epoch.current) return;
      setSelected(result.ok);
      if (!result.ok) setTip(result.message || '没定下来，再按一次');
      else playSfx('done');
    } catch {
      if (token === epoch.current) setTip('没等到电脑回话，看一眼电脑上开了没有');
    } finally {
      opening.current = false;
      if (token === epoch.current) setBusy(false);
    }
  };

  return (
    <V2Screen>
      <Shelf bar={{ ...bar, onRefresh: () => void refresh() }} books={books} index={index}
        onIndex={i => { if (!busy && i !== index) { action.current = null; playSfx('tap'); setIndex(i); } }}
        sizes={sizes} size={size && sizes.includes(size) ? size : null} onSize={n => { action.current = null; playSfx('tap'); setSize(n); setIndex(0); }}
        here={controls.peers.length} state={loading || (view && !current) ? 'loading' : unavailable ? 'failed' : 'ready'} onReload={() => void refresh()}
        canPick={app.isAdmin === true} waitFor={app.catalog.hasAdmin ? '等管理员选剧本' : '请在电脑上选剧本'}
        picked={selected} busy={busy} holdMs={900}
        onHoldStart={book => {
          if (!app.isAdmin || busy || opening.current || selected) return;
          action.current = { id: book.id, ctx: app.adminActionContext() };
          playSfx('down');
        }}
        onHoldCancel={() => { action.current = null; }}
        onPick={book => void open(book)} onGames={onGames} tip={app.online ? tip : '和电脑断开了，正在接回来'} onDismissTip={() => setTip('')} />
      {layers}
    </V2Screen>
  );
}
