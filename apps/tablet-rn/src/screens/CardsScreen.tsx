import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Platform } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { cardFaceAspectRatio } from '../data/models';
import { cardImageSource, cardThumbImageSource, isCardFaceVisible, seatImageSource } from '../data/pageImages';
import { getPref, setPref } from '../data/storage';
import { useAppReducedMotion } from '../theme/motion';
import { groupLabel, matchesClue } from '../utils/clueIndex';
import { playSfx } from '../utils/sfx';
import { CluesView, type CluesViewProps } from '../v2/CluesView';
import type { ClueImage, V2Clue } from '../v2/ClueCard';
import type { V2Section } from '../v2/Frame';
import { comparisonScope, orderCards } from './utils/clueBindings';
import { V2Screen } from './V2Screen';

export { RollingCount } from './CardStage';

type Options = { justReconnected?: boolean; onDevices?: () => void };
type Layout = CluesViewProps['layout'];
let cachedLayout: Layout = 'fan';

function tap() {
  playSfx('tap');
  if (Platform.OS !== 'web') void Haptics.selectionAsync()?.catch(() => {});
}

export function CardsScreen(props: Options) {
  const app = useAppState();
  const scope = comparisonScope(app);
  // 老界面的待配对卡、搜索结果、发牌提醒都不能跟着换机、换局或重领。
  return <V2Screen><TableCards key={scope} scope={scope} {...props} /></V2Screen>;
}

function TableCards({ scope, justReconnected, onDevices }: Options & { scope: string }) {
  const app = useAppState();
  const reduced = useAppReducedMotion();
  const [layout, setLayout] = useState<Layout>(() => app.showDemoMode ? 'fan' : cachedLayout);
  const changedLayout = useRef(false);
  useEffect(() => {
    if (app.showDemoMode) return;
    let mounted = true;
    void getPref('localdm.cardLayout').then(value => {
      if (!mounted || changedLayout.current) return;
      cachedLayout = value === 'grid' ? 'grid' : 'fan';
      setLayout(cachedLayout);
    });
    return () => { mounted = false; };
  }, [app.showDemoMode]);
  function chooseLayout(next: Layout) {
    if (layout === next) return;
    changedLayout.current = true;
    tap();
    setLayout(next);
    if (!app.showDemoMode) {
      cachedLayout = next;
      void setPref('localdm.cardLayout', next === 'grid' ? 'grid' : 'wall');
    }
  }

  const { available, byId, groups } = useMemo(() => {
    const ordered = orderCards(app.catalog.cards);
    const available = ordered.filter(card => card.isAvailable);
    const live = new Map<string, boolean>();
    for (const card of ordered) live.set(card.groupName, !!live.get(card.groupName) || card.isAvailable);
    return {
      available, byId: new Map(available.map(card => [card.cardId, card])),
      groups: Array.from(live, ([key, enabled]) => ({ key, paused: !enabled })),
    };
  }, [app.catalog.cards]);

  const [fresh, setFresh] = useState(() => new Set<string>());
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previous = useRef(byId);
  useEffect(() => {
    const arrived = [...byId.keys()].filter(id => !previous.current.has(id));
    previous.current = byId;
    if (!arrived.length) return;
    setFresh(ids => new Set([...ids, ...arrived]));
    playSfx('land');
    if (Platform.OS !== 'web') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)?.catch(() => {});
    }
    setToast('主持人发来 ' + arrived.length + ' 张线索');
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), 2800);
  }, [byId]);
  useEffect(() => () => { if (timer.current !== null) clearTimeout(timer.current); }, []);

  const empty = available.length === 0;
  const emptySince = useRef<number | null>(null);
  const [dealt, setDealt] = useState(!empty);
  useEffect(() => {
    if (empty) {
      emptySince.current = Date.now();
      setDealt(false);
      return;
    }
    if (dealt) return;
    const wait = Math.max(0, 2500 - (Date.now() - (emptySince.current ?? Date.now())));
    const reveal = setTimeout(() => setDealt(true), reduced ? 0 : wait);
    return () => clearTimeout(reveal);
  }, [empty, dealt, reduced]);

  // app.cardViews 为原地更新的 Map。仅在可见卡片状态变化时更新对象，
  // 避免无关的聊天通知不断重置放大图的「确已展示」计时。
  const faces = available.map(card => {
    const view = app.cardView(card.cardId);
    return Number(view.showBack) + 2 * Number(view.seen);
  }).join('');
  const clues = useMemo<V2Clue[]>(() => available.map((card, i) => {
    const id = card.cardId;
    const bits = Number(faces[i]);
    const seen = (bits & 2) !== 0;
    return {
      id, group: card.groupName, order: card.sourceOrder,
      ratio: cardFaceAspectRatio(card, false), backRatio: cardFaceAspectRatio(card, true),
      hasBack: card.hasBack, showBack: (bits & 1) !== 0,
      opened: app.hasInspectedCard(id), seen, fresh: !seen && fresh.has(id),
    };
  }), [available, faces, app, app.cardInspectionRevision, fresh]);

  const currentCard = useCallback((id: string) => {
    if (app.readerAuthorizationPending || scope !== comparisonScope(app)) return undefined;
    return app.catalog.cards.find(card => card.cardId === id && card.isAvailable);
  }, [app, scope]);
  const image = useCallback<ClueImage>((id, side, size) => {
    const card = currentCard(id);
    if (!card || (!card.hasBack && (side === 'back' || !app.cardView(id).showBack))) return null;
    const source = resolveImageSource(size === 'thumb'
      ? cardThumbImageSource(app, id, side) : cardImageSource(app, id, side));
    return (typeof source === 'number' ? Image.resolveAssetSource(source) : source) ?? null;
  }, [app, currentCard]);
  const matches = useCallback((clue: V2Clue, query: string) => {
    const card = byId.get(clue.id);
    return !!card && matchesClue(card, query, clue.opened);
  }, [byId]);
  const onFlip = useCallback((id: string) => {
    if (!currentCard(id)) return;
    if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)?.catch(() => {});
    void app.recordCardView(id, { showBack: !app.cardView(id).showBack });
  }, [app, currentCard]);
  const onToggleSeen = useCallback((id: string) => {
    if (!currentCard(id)) return;
    playSfx('tap');
    void app.toggleCardSeen(id);
  }, [app, currentCard]);
  const onShown = useCallback((id: string) => {
    const card = currentCard(id);
    if (card && isCardFaceVisible(card, app.cardView(id).showBack)) void app.inspectCard(id, 'cards');
  }, [app, currentCard]);
  const onOpened = useCallback(() => {
    if (scope === comparisonScope(app)) app.clearPendingFocusCard();
  }, [app, scope]);

  const wasImmersive = useRef<boolean | null>(null);
  const onViewer = useCallback((open: boolean) => {
    if (open && wasImmersive.current === null) {
      wasImmersive.current = app.immersive;
      app.setCardViewerOpen(true);
      app.toggleImmersive(true);
      tap();
    } else if (!open && wasImmersive.current !== null) {
      const restore = wasImmersive.current;
      wasImmersive.current = null;
      app.setCardViewerOpen(false);
      app.toggleImmersive(restore);
    }
  }, [app]);
  useEffect(() => () => onViewer(false), [onViewer]);

  const freshTabs: V2Section[] = [];
  if (app.hasNewCards) freshTabs.push('cards');
  if (app.unreadTalk) freshTabs.push('talk');
  if (app.unreadWhisper && app.myRoleId) freshTabs.push('whisper');
  const role = app.myRole;
  const avatar = role?.seatImage && app.catalog.roles.every(r => !!r.seatImage)
    ? seatImageSource(app.api, role.seatImage) ?? null : null;
  const frame: CluesViewProps['frame'] = {
    fresh: freshTabs,
    onSection: next => {
      if (next === 'manual' && !app.handbookPageCount && !(app.truthUnlocked && app.truthPageCount)) return;
      tap();
      app.select(next);
    },
    seat: { name: role?.displayName ?? '未选角色', avatar, admin: app.isAdmin },
    onSeat: () => { playSfx('tap'); app.roleSheetOpen = true; app.notify(); },
    onDevices: () => { if (app.isAdmin) { playSfx('tap'); onDevices?.(); } },
    phase: app.ui?.phaseIndex > 0 ? { number: app.ui.phaseIndex, name: app.ui.phaseTitle } : null,
    onPhase: () => {
      playSfx('tap');
      if (!app.online) { void app.refreshNow(); return; }
      app.phaseSheetOpen = true;
      app.notify();
    },
    network: !app.online ? 'offline' : justReconnected ? 'back' :
      app.connectionHealth === 'suspected' ? 'reconnecting' : 'online',
    onReconnect: () => { playSfx('tap'); void app.refreshNow(); },
    onSettings: () => { playSfx('tap'); app.readingSheetOpen = true; app.notify(); },
  };

  return (
    <CluesView frame={frame} clues={dealt ? clues : []} groups={groups} groupName={groupLabel}
      image={image} matches={matches} layout={layout} onLayout={chooseLayout}
      onFlip={onFlip} onToggleSeen={onToggleSeen} onShown={onShown} onViewer={onViewer}
      scope={scope} openId={dealt ? app.pendingFocusCardId : null}
      onOpened={onOpened} toast={toast} />
  );
}
