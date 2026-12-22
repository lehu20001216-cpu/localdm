import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
} from 'react-native';
import { CardRelatedRecordsSheet } from '../components/CardRelatedRecordsSheet';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { cardFaceAspectRatio } from '../data/models';
import {
  cardImageSource,
  cardThumbImageSource,
  isCardFaceVisible,
  seatImageSource,
} from '../data/pageImages';
import { validateSourceJumpBack } from '../data/personalBoardStore';
import type { TimelineEvent, TimelineRangeExport } from '../data/personalTimelineStore';
import { resolveClueGroupLabel } from '../utils/clueIndex';
import { MODAL_ORIENTATIONS } from '../utils/modalOrientations';
import { V2_LAYERS } from '../v2/layers';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { RoleSeatModal } from '../v2-pages/RoleSeatModal';
import type { Clue, ClueImage } from '../v3/clueLayout';
import { Timeline, type TimelinePerson, type TimelineProps } from '../v3/Timeline';
import { useSessionFrame } from './ReaderPort';
import { orderCards } from './utils/clueBindings';
import { V2Screen } from './V2Screen';

export interface TimelineScreenProps {
  justReconnected?: boolean;
  onDevices?: () => void;
}

function TimelineScreenContent({
  justReconnected = false,
  onDevices = () => {},
}: TimelineScreenProps) {
  const app = useAppState();
  const { frame, seatModal, controls } = useSessionFrame(justReconnected, onDevices);
  const timeline = app.personalTimeline;
  const clipboard = app.appClipboard;
  const scope = app.boardIsolationScope;

  const subscribeStores = useCallback(
    (listener: () => void) => {
      const unsubTimeline = timeline.subscribe(listener);
      const unsubClipboard = clipboard.subscribe(listener);
      return () => {
        unsubTimeline();
        unsubClipboard();
      };
    },
    [timeline, clipboard],
  );
  const readStoreRevision = useCallback(
    () => `${timeline.revision}:${clipboard.revision}`,
    [timeline, clipboard],
  );
  useSyncExternalStore(subscribeStores, readStoreRevision, readStoreRevision);

  useEffect(() => {
    if (!timeline.isBound && (app.myRoleId || app.catalog.mine)) {
      void app.bindReaderNotes();
    }
  }, [app, timeline.isBound, app.myRoleId, app.catalog.mine]);

  // Web & iPad hardware keyboard undo/redo
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) {
          timeline.redo();
        } else {
          timeline.undo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [timeline]);

  const [tip, setTip] = useState<string | null>(null);
  const tipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showTip = useCallback((message: string, ms = 2400) => {
    setTip(message);
    if (tipTimerRef.current) clearTimeout(tipTimerRef.current);
    tipTimerRef.current = setTimeout(() => setTip(null), ms);
  }, []);
  useEffect(
    () => () => {
      if (tipTimerRef.current) clearTimeout(tipTimerRef.current);
    },
    [],
  );

  const [notesRoleId, setNotesRoleId] = useState<string | null>(null);
  const [, setNotesRev] = useState(0);
  useEffect(() => {
    const notes = app.readerNotes;
    if (!notes || typeof notes.subscribe !== 'function') return;
    return notes.subscribe(() => setNotesRev((n) => n + 1));
  }, [app.readerNotes]);

  const currentRoleId = app.myRoleId ?? app.catalog.mine ?? null;

  const people = useMemo<TimelinePerson[]>(() => {
    const mapped = app.catalog.roles.map((role) => ({
      id: role.roleId,
      name: role.displayName,
      face:
        role.seatImage && typeof app.api?.imageSource === 'function'
          ? (seatImageSource(app.api, role.seatImage) ?? null)
          : null,
    }));
    if (!currentRoleId) return mapped;
    const selfIndex = mapped.findIndex((p) => p.id === currentRoleId);
    if (selfIndex <= 0) return mapped;
    return [
      mapped[selfIndex]!,
      ...mapped.slice(0, selfIndex),
      ...mapped.slice(selfIndex + 1),
    ];
  }, [app.api, app.catalog.roles, currentRoleId]);

  const readCardView = useCallback(
    (cardId: string) => {
      if (typeof app.cardView === 'function') return app.cardView(cardId);
      return app.cardViews.get(cardId);
    },
    [app],
  );

  // app.cardViews 与测试中 catalog.cards 可能原地更新，通过轻量签名确保实时同步
  const cardsSignature = app.catalog.cards
    .map((card) => {
      const view = readCardView(card.cardId);
      const opened = typeof app.hasInspectedCard === 'function' ? app.hasInspectedCard(card.cardId) : false;
      return `${card.cardId}:${card.isAvailable === false ? 0 : 1}:${view?.showBack ? 1 : 0}:${view?.seen ? 1 : 0}:${opened ? 1 : 0}`;
    })
    .join('|');
  const cardInspectionRevision = app.cardInspectionRevision;

  const { clues, groupName } = useMemo(() => {
    void cardsSignature;
    void cardInspectionRevision;
    const ordered = orderCards(app.catalog.cards, app.catalog.clueGroups);
    const available = ordered.filter((card) => card.isAvailable !== false);
    const cardGroupDisplay = new Map<string, string>();
    for (const card of ordered) {
      if (card.groupDisplayName && !cardGroupDisplay.has(card.groupName)) {
        cardGroupDisplay.set(card.groupName, card.groupDisplayName);
      }
    }
    const metaByKey = new Map((app.catalog.clueGroups ?? []).map((g) => [g.rawKey, g]));
    const resolveGroupName = (rawKey: string) =>
      resolveClueGroupLabel(rawKey, metaByKey, cardGroupDisplay.get(rawKey));
    const list: Clue[] = available.map((card) => {
      const view = readCardView(card.cardId);
      return {
        id: card.cardId,
        group: card.groupName,
        order: card.sourceOrder,
        ratio: cardFaceAspectRatio(card, false),
        backRatio: cardFaceAspectRatio(card, true),
        hasBack: card.hasBack,
        showBack: Boolean(view?.showBack),
        opened:
          typeof app.hasInspectedCard === 'function' ? app.hasInspectedCard(card.cardId) : false,
        seen: Boolean(view?.seen),
        fresh: false,
      };
    });
    return { clues: list, groupName: resolveGroupName };
  }, [app, cardsSignature, cardInspectionRevision, readCardView]);

  const image = useCallback<ClueImage>(
    (id, side, size) => {
      if (app.readerAuthorizationPending) return null;
      const card = app.catalog.cards.find((c) => c.cardId === id && c.isAvailable !== false);
      const view = readCardView(id);
      if (!card || (!card.hasBack && (side === 'back' || !view?.showBack))) return null;
      const source = resolveImageSource(
        size === 'thumb' ? cardThumbImageSource(app, id, side) : cardImageSource(app, id, side),
      );
      if (typeof source === 'number') {
        return typeof Image?.resolveAssetSource === 'function'
          ? (Image.resolveAssetSource(source) ?? null)
          : null;
      }
      return source ?? null;
    },
    [app, readCardView],
  );

  const clip = clipboard.read(scope);

  const handleCopy = useCallback<TimelineProps['onCopy']>(
    (item) => {
      clipboard.write(scope, {
        kind: item.kind,
        text: item.text,
        cardId: item.cardId ?? null,
        sourcePage: item.page ?? 0,
        sourceRoleId: item.roleId ?? currentRoleId,
        sourceLabel: item.label,
        width: item.width,
        height: item.height,
      });
      showTip('已复制', 2200);
    },
    [clipboard, scope, currentRoleId, showTip],
  );

  const handleBoard = useCallback(
    (block: TimelineRangeExport) => {
      app.sharedBoardQueue.enqueue(scope, {
        kind: 'text',
        text: block.summaryText,
        sourcePage: 0,
        sourceRoleId: currentRoleId,
        sourceLabel: block.sourceLabel,
        width: block.width,
        height: block.height,
      });
      showTip('已贴到共享黑板', 2500);
    },
    [app.sharedBoardQueue, scope, currentRoleId, showTip],
  );

  const handleSource = useCallback(
    (ev: TimelineEvent) => {
      if (ev.kind === 'card' && ev.cardId) {
        const card = app.catalog.cards.find(
          (c) => c.cardId === ev.cardId && c.isAvailable !== false,
        );
        if (!card) {
          showTip('该线索卡已被收回', 2000);
          return;
        }
        const view = readCardView(card.cardId);
        if (!isCardFaceVisible(card, Boolean(view?.showBack))) {
          showTip('该线索卡尚未翻开，请前往线索页翻开后查看', 2200);
          return;
        }
        if (typeof app.jumpToCard === 'function') {
          app.jumpToCard(card.cardId);
        } else {
          void app.inspectCard(card.cardId, 'cards');
          app.select('cards');
        }
        return;
      }

      if (ev.sourcePage && ev.sourcePage > 0) {
        const check = validateSourceJumpBack({
          entry: { page: ev.sourcePage, sourceRoleId: ev.sourceRoleId ?? null },
          currentRoleId,
          openedPages: app.openedPages ?? 0,
          totalPages: app.rolePageCount ?? 0,
        });
        if (!check.allowed) {
          showTip(check.message ?? '当前无法跳转至该出处', 2400);
          return;
        }
        app.setPage(ev.sourcePage);
        app.select('book');
      }
    },
    [app, currentRoleId, readCardView, showTip],
  );

  const handlePerson = useCallback((id: string) => {
    setNotesRoleId(id);
  }, []);

  const notesPersonName = useMemo(() => {
    if (!notesRoleId) return '';
    return (
      people.find((p) => p.id === notesRoleId)?.name ??
      timeline.getAllLanes().find((l) => l.roleId === notesRoleId)?.name ??
      notesRoleId
    );
  }, [notesRoleId, people, timeline]);

  const overlay = (
    <>
      <RoleSeatModal {...seatModal} />
      {notesRoleId && (
        <Modal supportedOrientations={MODAL_ORIENTATIONS}
          visible
          transparent
          animationType="fade"
          statusBarTranslucent
          onRequestClose={() => setNotesRoleId(null)}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={StyleSheet.absoluteFill}
            pointerEvents="box-none"
          >
            <WebDialogContainer
              testID="timeline-role-notes-overlay"
              accessibilityLabel={`关于 ${notesPersonName} 的笔记`}
              onClose={() => setNotesRoleId(null)}
              pointerEvents="box-none"
              style={[StyleSheet.absoluteFill, { zIndex: V2_LAYERS.modal }]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="关闭人物笔记"
                onPress={() => setNotesRoleId(null)}
                style={StyleSheet.absoluteFill}
              />
              <CardRelatedRecordsSheet
                title={`关于 ${notesPersonName} 的笔记`}
                showMessagesSection={false}
                notesSectionTitle="笔记"
                messages={[]}
                notes={app.readerNotes?.entriesForRole?.(notesRoleId) ?? []}
                onJumpToChannel={() => {}}
                onAddNote={(text) => {
                  const entry = app.readerNotes?.addRoleNote?.(notesRoleId, text, {
                    phaseTitle: app.ui?.phaseTitle ?? null,
                    speakerName: notesPersonName,
                  });
                  return Boolean(entry);
                }}
                onClose={() => setNotesRoleId(null)}
              />
            </WebDialogContainer>
          </KeyboardAvoidingView>
        </Modal>
      )}
      <ReadingSettingsModal {...controls.settings} />
    </>
  );

  return (
    <Timeline
      frame={frame}
      store={timeline}
      people={people}
      clues={clues}
      image={image}
      groupName={groupName}
      clip={clip}
      onCopy={handleCopy}
      onBoard={handleBoard}
      onSource={handleSource}
      onPerson={handlePerson}
      tip={tip}
      overlay={overlay}
    />
  );
}

export function TimelineScreen(props: TimelineScreenProps) {
  return (
    <V2Screen>
      <TimelineScreenContent {...props} />
    </V2Screen>
  );
}
