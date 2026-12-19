import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useAppState } from '../../../data/AppStateContext';
import type { Stage, TabletSubmissionItem } from '../../../data/models';
import { useTheme } from '../../../theme/ThemeContext';
import type { HostEvent, MinigameBridge, MinigameThemeMode, NavTarget } from '../types';
import { computeServerNowFromCountdown } from './alertQueue';
import {
  clearOtherRoomsMinigameStorage,
  clearRoomMinigameStorage,
  migrateWaitingRoomStorage,
} from './storage';

export { computeServerNowFromCountdown };

export const SUBMISSIONS_POLL_INTERVAL_MS = 2500;

export function resolveMinigameRoomId(
  sessionId: string | null | undefined,
  serverAddress: string | null | undefined,
): string {
  const sid = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (sid.length > 0) return sid;
  const addr = typeof serverAddress === 'string' ? serverAddress.trim() : '';
  return `host:${addr || 'local'}`;
}

export function isWaitingRoomId(roomId: string): boolean {
  return roomId.startsWith('host:');
}

export function diffActiveSubmissions(
  prevOpenIds: ReadonlySet<string>,
  items: readonly TabletSubmissionItem[],
): {
  opened: string[];
  closed: string[];
  nextOpenIds: Set<string>;
} {
  const nextOpenIds = new Set<string>();
  for (const item of items) {
    if (!item.allCollected && !item.revealed && item.mySubmission === null) {
      nextOpenIds.add(item.submissionId);
    }
  }
  const opened: string[] = [];
  const closed: string[] = [];
  for (const id of nextOpenIds) {
    if (!prevOpenIds.has(id)) opened.push(id);
  }
  for (const id of prevOpenIds) {
    if (!nextOpenIds.has(id)) closed.push(id);
  }
  return { opened, closed, nextOpenIds };
}

interface BridgeSnapshot {
  stage: Stage;
  storyState: string;
  online: boolean;
  hasNewCards: boolean;
  cardCount: number;
  unreadWhisper: number;
  lastAssistantWhisperSeq: number;
  phaseKey: string;
  myRoleId: string | null;
  takenOverRoleId: string | null;
}

function getLastAssistantWhisperSeq(
  messages: readonly { sequence: number; role: 'user' | 'assistant' }[],
): number {
  let maxSeq = 0;
  for (const m of messages) {
    if (m.role === 'assistant' && m.sequence > maxSeq) {
      maxSeq = m.sequence;
    }
  }
  return maxSeq;
}

/**
 * 唯一允许只读主应用 AppState 的桥接层。
 * 除显式白名单页面跳转 `app.select(...)` 外，禁止调用主应用任何写方法。
 */
export function useMinigameBridge(
  isOpen: boolean,
  onCloseOverlay: () => void,
  onEmitEvent: (event: HostEvent) => void,
): MinigameBridge {
  const app = useAppState();
  const palette = useTheme();
  const theme: MinigameThemeMode = palette.isDark ? 'dark' : 'light';

  const sessionId = app.sessionId || app.catalog?.sessionId || null;
  const serverAddress = app.serverAddress || '';
  const roomId = resolveMinigameRoomId(sessionId, serverAddress);

  // 1. 房间切换、候场平滑迁移与退出清理（始终生效，即使覆层关闭）
  const prevRoomRef = useRef<{
    roomId: string;
    serverAddress: string;
    stage: Stage;
  } | null>(null);

  useEffect(() => {
    const prev = prevRoomRef.current;
    prevRoomRef.current = { roomId, serverAddress, stage: app.stage };
    if (!prev) return;

    // 主动断开退回连接页：清理原房间小游戏存档
    if (prev.stage !== 'connect' && app.stage === 'connect') {
      void clearRoomMinigameStorage(prev.roomId);
      return;
    }

    if (prev.roomId === roomId) return;

    // 同主机从等待室 (host:<addr>) 首次获得真实 sessionId：平滑迁移进度
    if (
      isWaitingRoomId(prev.roomId) &&
      !isWaitingRoomId(roomId) &&
      prev.serverAddress === serverAddress
    ) {
      void migrateWaitingRoomStorage(prev.roomId, roomId);
      return;
    }

    // 更换 sessionId 或更换主机地址：清理旧房间小游戏键
    void clearOtherRoomsMinigameStorage(roomId);
  }, [roomId, serverAddress, app.stage]);

  // 2. 服务器时间校准锚点（基于 app.ui.countdown）
  const countdown = app.ui?.countdown ?? null;
  const countdownKey = countdown
    ? `${countdown.status}:${countdown.version}:${countdown.remainingSeconds}:${countdown.targetUtc ?? ''}`
    : '';
  const countdownAnchorRef = useRef<{ key: string; localMs: number } | null>(null);
  if (countdown && countdown.status === 'Running') {
    if (countdownAnchorRef.current?.key !== countdownKey) {
      countdownAnchorRef.current = { key: countdownKey, localMs: Date.now() };
    }
  } else {
    countdownAnchorRef.current = null;
  }

  const countdownRef = useRef(countdown);
  countdownRef.current = countdown;

  const serverNow = useCallback(() => {
    return computeServerNowFromCountdown(
      countdownRef.current,
      countdownAnchorRef.current?.localMs ?? null,
      Date.now(),
    );
  }, []);

  // 3. 打开后监听主局状态增量，绝不重放打开前历史事件
  const emitRef = useRef(onEmitEvent);
  emitRef.current = onEmitEvent;
  const eventSeqRef = useRef(0);
  const nextEventId = useCallback((prefix: string) => {
    eventSeqRef.current += 1;
    return `${prefix}:${eventSeqRef.current}`;
  }, []);

  const selfDevice = app.catalog?.devices?.find((d) => d.isSelf);
  const stage = app.stage;
  const storyState = app.catalog?.storyState ?? 'None';
  const online = app.online ?? false;
  const hasNewCards = Boolean(app.hasNewCards);
  const cardCount = app.catalog?.cards?.length ?? 0;
  const unreadWhisper = app.unreadWhisper ?? 0;
  const lastAssistantWhisperSeq = getLastAssistantWhisperSeq(app.whisperMessages ?? []);
  const phaseKey = `${app.ui?.phaseId ?? ''}:${app.ui?.phaseIndex ?? 0}:${app.ui?.revision ?? 0}`;
  const myRoleId = app.myRoleId ?? null;
  const takenOverRoleId = selfDevice?.takenOverRoleId ?? null;

  const baselineRef = useRef<BridgeSnapshot | null>(null);

  useEffect(() => {
    if (!isOpen) {
      baselineRef.current = null;
      return;
    }

    const currentSnapshot: BridgeSnapshot = {
      stage,
      storyState,
      online,
      hasNewCards,
      cardCount,
      unreadWhisper,
      lastAssistantWhisperSeq,
      phaseKey,
      myRoleId,
      takenOverRoleId,
    };

    const now = Date.now();
    if (!baselineRef.current) {
      baselineRef.current = currentSnapshot;
      // 仅对“当前正在进行的选角”或“当前离线态”补一条状态条；绝不重放历史线索/私聊/阶段变化
      if (currentSnapshot.stage === 'pickRole') {
        emitRef.current({
          id: `ongoing:roleSelect:${roomId}`,
          type: 'roleSelect',
          target: { kind: 'roleSelect' },
          receivedAt: now,
        });
      }
      if (!currentSnapshot.online) {
        emitRef.current({
          id: `ongoing:disconnected:${roomId}`,
          type: 'disconnected',
          receivedAt: now,
        });
      }
      return;
    }

    const prev = baselineRef.current;
    baselineRef.current = currentSnapshot;

    // 正式开局
    if (prev.stage !== 'inGame' && currentSnapshot.stage === 'inGame') {
      emitRef.current({
        id: nextEventId('gameStarted'),
        type: 'gameStarted',
        target: { kind: 'shell' },
        receivedAt: now,
      });
    }

    // 选角开放
    if (
      (prev.stage !== 'pickRole' && currentSnapshot.stage === 'pickRole') ||
      (prev.storyState !== 'Ready' &&
        currentSnapshot.storyState === 'Ready' &&
        (currentSnapshot.stage === 'waitingStory' || currentSnapshot.stage === 'opened' || currentSnapshot.stage === 'lobby'))
    ) {
      emitRef.current({
        id: nextEventId('roleSelect'),
        type: 'roleSelect',
        target: { kind: 'roleSelect' },
        receivedAt: now,
      });
    }

    // 房间关闭 / 解散
    if (
      (prev.stage === 'inGame' &&
        (currentSnapshot.stage === 'connect' || currentSnapshot.stage === 'waitingStory')) ||
      (prev.storyState === 'Ready' && currentSnapshot.storyState === 'None')
    ) {
      void clearRoomMinigameStorage(roomId);
      emitRef.current({
        id: nextEventId('roomClosed'),
        type: 'roomClosed',
        receivedAt: now,
      });
    }

    // 被接管 / 失去座位
    if (
      (currentSnapshot.takenOverRoleId &&
        currentSnapshot.takenOverRoleId !== prev.takenOverRoleId) ||
      (prev.stage === 'inGame' && prev.myRoleId && !currentSnapshot.myRoleId && currentSnapshot.stage === 'pickRole')
    ) {
      void clearRoomMinigameStorage(roomId);
      emitRef.current({
        id: nextEventId('kicked'),
        type: 'kicked',
        receivedAt: now,
      });
    }

    // 断线 / 重连
    if (prev.online && !currentSnapshot.online) {
      emitRef.current({
        id: nextEventId('disconnected'),
        type: 'disconnected',
        receivedAt: now,
      });
    } else if (!prev.online && currentSnapshot.online) {
      emitRef.current({
        id: nextEventId('reconnected'),
        type: 'reconnected',
        receivedAt: now,
      });
    }

    // 新线索（仅局内）
    if (
      currentSnapshot.stage === 'inGame' &&
      ((!prev.hasNewCards && currentSnapshot.hasNewCards) ||
        currentSnapshot.cardCount > prev.cardCount)
    ) {
      emitRef.current({
        id: nextEventId('newClue'),
        type: 'newClue',
        target: { kind: 'cards' },
        receivedAt: now,
      });
    }

    // 主持人私聊（仅局内）
    if (
      currentSnapshot.stage === 'inGame' &&
      (currentSnapshot.unreadWhisper > prev.unreadWhisper ||
        currentSnapshot.lastAssistantWhisperSeq > prev.lastAssistantWhisperSeq)
    ) {
      emitRef.current({
        id: nextEventId('hostWhisper'),
        type: 'hostWhisper',
        target: { kind: 'whisper' },
        receivedAt: now,
      });
    }

    // 阶段更新（仅局内）
    if (
      prev.stage === 'inGame' &&
      currentSnapshot.stage === 'inGame' &&
      prev.phaseKey !== currentSnapshot.phaseKey
    ) {
      emitRef.current({
        id: nextEventId('phaseChanged'),
        type: 'phaseChanged',
        target: { kind: 'phase' },
        receivedAt: now,
      });
    }
  }, [
    isOpen,
    roomId,
    nextEventId,
    stage,
    storyState,
    online,
    hasNewCards,
    cardCount,
    unreadWhisper,
    lastAssistantWhisperSeq,
    phaseKey,
    myRoleId,
    takenOverRoleId,
  ]);

  // 4. 仅在打开小游戏 + inGame + 在线时只读轮询 /tablet/submissions (2.5s)
  const submissionsPollActive = isOpen && app.stage === 'inGame' && app.online && app.api !== null;
  const apiRef = useRef(app.api);
  apiRef.current = app.api;

  useEffect(() => {
    if (!submissionsPollActive) return;

    let cancelled = false;
    let activeAbort: AbortController | null = null;
    let openIds = new Set<string>();

    const pollOnce = async () => {
      const api = apiRef.current;
      if (cancelled || !api || typeof api.readSubmissions !== 'function') return;
      activeAbort?.abort();
      const controller = new AbortController();
      activeAbort = controller;
      try {
        const res = await api.readSubmissions(controller.signal);
        if (cancelled || res.status !== 200 || !res.body) return;
        const diff = diffActiveSubmissions(openIds, res.body.items);
        openIds = diff.nextOpenIds;
        const now = Date.now();
        for (const id of diff.opened) {
          // TabletSubmissionItem 无 deadlineAt 字段，绝不伪造单题倒计时
          emitRef.current({
            id: `ballotOpened:${id}`,
            type: 'ballotOpened',
            ballotId: id,
            target: { kind: 'ballot', ballotId: id },
            receivedAt: now,
          });
        }
        for (const id of diff.closed) {
          emitRef.current({
            id: `ballotClosed:${id}`,
            type: 'ballotClosed',
            ballotId: id,
            receivedAt: now,
          });
        }
      } catch {
        // 轮询失败或被 abort 静默忽略，不影响小游戏或主局
      } finally {
        if (activeAbort === controller) {
          activeAbort = null;
        }
      }
    };

    void pollOnce();
    const timer = setInterval(() => {
      void pollOnce();
    }, SUBMISSIONS_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
      activeAbort?.abort();
      activeAbort = null;
    };
  }, [submissionsPollActive]);

  // 5. 白名单跳转回调：收起覆层并切到对应主局页签
  const onNavigate = useCallback(
    (target: NavTarget) => {
      onCloseOverlay();
      if (app.stage !== 'inGame') return;
      switch (target.kind) {
        case 'ballot':
        case 'talk':
          app.select('talk');
          break;
        case 'cards':
          app.select('cards');
          break;
        case 'whisper':
          if (app.myRoleId) {
            app.select('whisper');
          } else {
            app.select('talk');
          }
          break;
        case 'phase':
        case 'shell':
        case 'roleSelect':
          break;
      }
    },
    [app, onCloseOverlay],
  );

  return useMemo<MinigameBridge>(
    () => ({
      theme,
      roomId,
      unreadTalk: app.unreadTalk ?? 0,
      isInGame: app.stage === 'inGame',
      online: app.online ?? false,
      serverNow,
      onNavigate,
    }),
    [theme, roomId, app.unreadTalk, app.stage, app.online, serverNow, onNavigate],
  );
}
