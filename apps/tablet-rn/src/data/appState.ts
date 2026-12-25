import { samePalette } from '../../../../design/tokens/runtimePalette';
import { setUserMotionEnabled } from '../theme/motion';
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import {
  type CardInspectSource,
  classifyLinkFailure,
  computeJitteredBackoffMs,
  describeLinkFailure,
  type FetchLike,
  type LinkFailure,
  type HintRequestPayload,
  type SayRequestPayload,
  TabletApi,
  TabletApiError,
} from './api';
import { isAbortError, sharedImageLoadScheduler } from './imageLoadScheduler';
import { cardThumbImageSource, warmCachedImages } from './pageImages';
import {
  getAvailableDiskSpace,
  OfflineReaderCache,
  ReaderCacheScope,
} from './offlineReaderCache';
import {
  manifestPaths,
  manifestTotalBytes,
  manifestVersions,
  parsePublicReaderManifest,
  parseReaderManifest,
  type PublicReaderManifest,
  type ReaderManifest,
} from './readerManifest';
import { readerCacheProgress } from './readerCacheProgress';
import { clearGeneratedRolePdf } from './rolePdfStore';
import {
  FIXTURE_CATALOG,
  FIXTURE_PUBLIC,
  FIXTURE_ROLE_BOOK,
  FIXTURE_UI,
} from './fixtures';
import {
  deleteLocalPhotoIfUnused,
  loadStoredAvatarChoice,
  pickAndPersistAvatarPhoto,
  saveStoredAvatarChoice,
  shouldHealMyAvatar,
  uploadAvatarChoice,
} from './avatarSync';
import {
  type AvatarChoice,
  type AvatarTarget,
  type AvatarValidationContext,
  avatarChoiceEquals,
  normalizeAvatarChoice,
  resolvePublicSpeaker,
  shouldUseSeatPhotos,
} from './chatAvatar';
import { splitMentions } from './mentions';
import { LiveEvents, type LiveEventPayload, type LiveEventsConnector } from './liveEvents';
import {
  type AdminActionContext,
  type CardViewState,
  type Catalog,
  type ChatMessageBlock,
  type ClueCard,
  type DraftPaperStyle,
  emptyCatalog,
  emptyRoleBook,
  type GlassStylePref,
  type NightMode,
  type PackageSummary,
  type PrivateMessage,
  parseCardViews,
  parseCatalog,
  parsePrivateMessage,
  parsePrivateMessages,
  parsePublicMessage,
  parseRoleBook,
  parseRoleReadingStagePlan,
  parseTableUi,
  seatTakeoverToken,
  type PublicMessage,
  type Role,
  type RoleBook,
  type RoleReadingStagePlan,
  type Section,
  type Stage,
  type TableUi,
  type ThemeModePref,
  waitingTableUi,
} from './models';
import { PencilKitBridge } from './nativeBridge';
import { friction } from './friction';
import { ReaderNotes } from './readerNotes';
import { AppClipboard, type BoardIsolationScope } from './appClipboard';
import { PersonalBoardStore } from './personalBoardStore';
import { PersonalTimelineStore } from './personalTimelineStore';
import { SharedBoardPendingQueue } from './sharedBoardQueue';
import {
  parseWireSharedBoardEvent,
  SharedBoardStore,
  type SharedBoardPresenceViewer,
} from './sharedBoardStore';
import { readerPaging } from './readerPaging';
import { TalkReadScope } from './talkReadScope';
import { getPref, removePref, setPref, clearAllPrefs, runFactoryResetHooks } from './storage';
import { resetClueBookmarkCache } from './clueBookmarks';
import { clearErrorLog } from './errorLog';
import { CardInspectionQueue, inspectionKey } from './cardInspections';
import { captureTaskIdentity, isTaskIdentityCurrent, type TabletTaskIdentity } from './taskIdentity';
import { MAX_MESSAGE_LENGTH } from './mentions';
import { findLocalDm, probeIdentify, type ProbeFetch } from './discovery';
import { publicCacheKey, roleCacheKey, routeFor, storyOpenKey } from './route';

export interface ImageSourceDesc {
  kind: 'uri' | 'fake' | 'unavailable';
  uri?: string;
  headers?: Record<string, string>;
  fakeKey?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseHandbookErrata(value: unknown): Array<{ title: string; text: string }> {
  if (!Array.isArray(value)) return [];
  const items: Array<{ title: string; text: string }> = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    if (!text) continue;
    const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : '官方勘误';
    items.push({ title, text });
  }
  return items;
}

interface ReadingProgressIdentity {
  readonly sessionId: string;
  readonly generation: number;
  readonly roleId: string;
  readonly claimEpoch: number;
  readonly transitionEpoch: number;
  readonly instanceId: string;
}

interface ReadingProgressSync {
  task: TabletTaskIdentity;
  claim: ReadingProgressIdentity | null;
  identity: ReadingProgressIdentity | null;
  pendingPage: number | null;
  busy: boolean;
}

async function readProgress(api: TabletApi): Promise<Record<string, unknown> | null> {
  try {
    const response = await api.get('/tablet/role/progress');
    // A missing endpoint or an unclaimed seat is not a transient network failure.
    if (response.status === 404 || response.status === 403) return {};
    if (response.status === 200) {
      const data: unknown = JSON.parse(await response.text());
      // An incomplete identity is retryable, never authority to restore or post a page.
      if (!isRecord(data) || ('identity' in data && !parseReadingProgressIdentity(data.identity))) return null;
      return data;
    }
  } catch {
    // The book remains usable; a successful catalog poll can retry the read.
  }
  return null;
}

function parseReadingProgressIdentity(value: unknown): ReadingProgressIdentity | null {
  if (!isRecord(value) || typeof value.sessionId !== 'string' || typeof value.generation !== 'number' ||
      typeof value.roleId !== 'string' || typeof value.claimEpoch !== 'number' ||
      typeof value.transitionEpoch !== 'number' || typeof value.instanceId !== 'string') return null;
  return Object.freeze({
    sessionId: value.sessionId,
    generation: value.generation,
    roleId: value.roleId,
    claimEpoch: value.claimEpoch,
    transitionEpoch: value.transitionEpoch,
    instanceId: value.instanceId,
  });
}

function isDraftPaperStyle(value: unknown): value is DraftPaperStyle {
  return value === 'blank' || value === 'lined' || value === 'grid';
}

interface CardViewIntent {
  seen: boolean;
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function cardViewsRecordEqual(a: Record<string, CardViewState>, b: Record<string, CardViewState>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    const va = a[key];
    const vb = b[key];
    if (!va || !vb || va.seen !== vb.seen || va.showBack !== vb.showBack || va.version !== vb.version) {
      return false;
    }
  }
  return true;
}

function readingStagePlansEqual(
  a: RoleReadingStagePlan | null | undefined,
  b: RoleReadingStagePlan | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return !a && !b;
  if (
    a.allowedStageIndex !== b.allowedStageIndex ||
    a.allowedMaxPage !== b.allowedMaxPage ||
    a.stages.length !== b.stages.length
  ) {
    return false;
  }
  for (let i = 0; i < a.stages.length; i++) {
    const sa = a.stages[i]!;
    const sb = b.stages[i]!;
    if (
      sa.stageIndex !== sb.stageIndex ||
      sa.stageId !== sb.stageId ||
      sa.label !== sb.label ||
      sa.startPage !== sb.startPage ||
      sa.endPage !== sb.endPage ||
      (sa.stopEvidence ?? null) !== (sb.stopEvidence ?? null)
    ) {
      return false;
    }
  }
  return true;
}

function catalogEquals(a: Catalog, b: Catalog): boolean {
  if (a === b) return true;
  if (
    a.storyTitle !== b.storyTitle ||
    a.publicCoverUrl !== b.publicCoverUrl ||
    a.storyState !== b.storyState ||
    (a.storyId ?? null) !== (b.storyId ?? null) ||
    (a.packageId ?? null) !== (b.packageId ?? null) ||
    (a.phaseId ?? null) !== (b.phaseId ?? null) ||
    a.sessionStarted !== b.sessionStarted ||
    a.generation !== b.generation ||
    a.sessionId !== b.sessionId ||
    a.mine !== b.mine ||
    a.isAdmin !== b.isAdmin ||
    a.hasAdmin !== b.hasAdmin ||
    a.hasCardViews !== b.hasCardViews ||
    a.roles.length !== b.roles.length ||
    a.cards.length !== b.cards.length ||
    !setsEqual(a.claimedRoles, b.claimedRoles) ||
    !readingStagePlansEqual(a.readingStages, b.readingStages)
  ) {
    return false;
  }
  const ta = a.taskIdentity;
  const tb = b.taskIdentity;
  if (
    (ta?.sessionId ?? null) !== (tb?.sessionId ?? null) ||
    (ta?.generation ?? null) !== (tb?.generation ?? null) ||
    (ta?.roleId ?? null) !== (tb?.roleId ?? null) ||
    (ta?.claimEpoch ?? null) !== (tb?.claimEpoch ?? null) ||
    (ta?.transitionEpoch ?? null) !== (tb?.transitionEpoch ?? null) ||
    (ta?.instanceId ?? null) !== (tb?.instanceId ?? null)
  ) {
    return false;
  }
  for (let i = 0; i < a.roles.length; i++) {
    const ra = a.roles[i]!;
    const rb = b.roles[i]!;
    if (
      ra.roleId !== rb.roleId ||
      ra.displayName !== rb.displayName ||
      ra.publicDescription !== rb.publicDescription ||
      ra.seatImage !== rb.seatImage ||
      ra.publicImageUrl !== rb.publicImageUrl
    ) {
      return false;
    }
  }
  for (let i = 0; i < a.cards.length; i++) {
    const ca = a.cards[i]!;
    const cb = b.cards[i]!;
    if (
      ca.cardId !== cb.cardId ||
      ca.displayName !== cb.displayName ||
      ca.groupName !== cb.groupName ||
      ca.sourceOrder !== cb.sourceOrder ||
      ca.isAvailable !== cb.isAvailable ||
      ca.notReadyReason !== cb.notReadyReason ||
      ca.hasBack !== cb.hasBack ||
      ca.frontWidth !== cb.frontWidth ||
      ca.frontHeight !== cb.frontHeight ||
      ca.backWidth !== cb.backWidth ||
      ca.backHeight !== cb.backHeight ||
      ca.inspected !== cb.inspected ||
      ca.inspectedAt !== cb.inspectedAt ||
      ca.inspectedText !== cb.inspectedText ||
      ca.frontHash !== cb.frontHash ||
      ca.backHash !== cb.backHash
    ) {
      return false;
    }
  }
  const devA = a.devices ?? [];
  const devB = b.devices ?? [];
  if (devA.length !== devB.length) return false;
  for (let i = 0; i < devA.length; i++) {
    const da = devA[i]!;
    const db = devB[i]!;
    if (
      da.id !== db.id ||
      da.label !== db.label ||
      da.isAdmin !== db.isAdmin ||
      da.isSelf !== db.isSelf ||
      da.roleId !== db.roleId ||
      da.roleName !== db.roleName ||
      da.online !== db.online ||
      da.takeoverToken !== db.takeoverToken ||
      da.takenOverRoleId !== db.takenOverRoleId ||
      da.lastSeenSecondsAgo !== db.lastSeenSecondsAgo ||
      da.takeoverAvailableInSeconds !== db.takeoverAvailableInSeconds
    ) {
      return false;
    }
  }
  const avA = a.avatars ?? {};
  const avB = b.avatars ?? {};
  const avKeysA = Object.keys(avA);
  const avKeysB = Object.keys(avB);
  if (avKeysA.length !== avKeysB.length) return false;
  for (const k of avKeysA) {
    if (avA[k] !== avB[k]) return false;
  }
  return cardViewsRecordEqual(a.cardViews, b.cardViews);
}

function tableUiEquals(a: TableUi, b: TableUi): boolean {
  if (a === b) return true;
  if (
    a.hostModelLabel !== b.hostModelLabel ||
    !samePalette(a.paletteOverrides, b.paletteOverrides) ||
    a.canAdvanceNow !== b.canAdvanceNow ||
    a.canOverrideCheckpointGate !== b.canOverrideCheckpointGate ||
    a.remainingCheckpoints !== b.remainingCheckpoints ||
    JSON.stringify(a.remainingCheckpointLabels ?? []) !== JSON.stringify(b.remainingCheckpointLabels ?? []) ||
    JSON.stringify(a.phaseNewClueGroups ?? []) !== JSON.stringify(b.phaseNewClueGroups ?? []) ||
    JSON.stringify(a.adminRoleNames) !== JSON.stringify(b.adminRoleNames) ||
    a.sessionId !== b.sessionId ||
    a.contentGeneration !== b.contentGeneration ||
    a.phaseId !== b.phaseId ||
    a.revision !== b.revision ||
    a.phaseTitle !== b.phaseTitle ||
    a.phaseIndex !== b.phaseIndex ||
    a.phaseCount !== b.phaseCount ||
    a.hint !== b.hint ||
    a.controlsNote !== b.controlsNote ||
    a.pendingMaterialCount !== b.pendingMaterialCount ||
    a.releasedMaterialCount !== b.releasedMaterialCount ||
    a.previousPhaseTitle !== b.previousPhaseTitle ||
    a.reviewUnlocked !== b.reviewUnlocked ||
    a.reviewPageCount !== b.reviewPageCount ||
    a.phases.length !== b.phases.length ||
    a.controls.length !== b.controls.length
  ) {
    return false;
  }
  for (let i = 0; i < a.phases.length; i++) {
    if (a.phases[i]!.title !== b.phases[i]!.title || a.phases[i]!.status !== b.phases[i]!.status) {
      return false;
    }
  }
  for (let i = 0; i < a.controls.length; i++) {
    const ca = a.controls[i]!;
    const cb = b.controls[i]!;
    if (ca.kind !== cb.kind || ca.label !== cb.label || ca.visible !== cb.visible || ca.enabled !== cb.enabled) {
      return false;
    }
  }
  const ha = a.hostActions ?? null;
  const hb = b.hostActions ?? null;
  if ((ha === null) !== (hb === null)) return false;
  if (ha && hb) {
    if (
      ha.opening !== hb.opening ||
      ha.askStatus !== hb.askStatus ||
      ha.askRules !== hb.askRules ||
      ha.replay !== hb.replay ||
      ha.confirmCorrection !== hb.confirmCorrection ||
      ha.dismissCorrection !== hb.dismissCorrection ||
      ha.correctionId !== hb.correctionId ||
      ha.correctionText !== hb.correctionText
    ) {
      return false;
    }
  }
  const ca = a.countdown ?? null;
  const cb = b.countdown ?? null;
  if ((ca === null) !== (cb === null)) return false;
  if (ca && cb) {
    if (
      ca.status !== cb.status ||
      ca.version !== cb.version ||
      ca.totalSeconds !== cb.totalSeconds ||
      (ca.targetUtc ?? null) !== (cb.targetUtc ?? null) ||
      (ca.status !== 'Running' && ca.remainingSeconds !== cb.remainingSeconds)
    ) {
      return false;
    }
  }
  const hta = a.hintTopics ?? [];
  const htb = b.hintTopics ?? [];
  if (hta.length !== htb.length) return false;
  for (let i = 0; i < hta.length; i++) {
    if (hta[i] !== htb[i]) return false;
  }
  const hsa = a.hintTopicStates ?? [];
  const hsb = b.hintTopicStates ?? [];
  if (hsa.length !== hsb.length) return false;
  for (let i = 0; i < hsa.length; i++) {
    const sa = hsa[i]!;
    const sb = hsb[i]!;
    if (
      sa.topicLabel !== sb.topicLabel ||
      sa.hintLevelGiven !== sb.hintLevelGiven ||
      sa.maxHintLevel !== sb.maxHintLevel ||
      sa.isExhausted !== sb.isExhausted ||
      sa.isSolved !== sb.isSolved
    ) {
      return false;
    }
  }
  return true;
}

function blocksEqual(a?: readonly ChatMessageBlock[], b?: readonly ChatMessageBlock[]): boolean {
  if (a === b) return true;
  const lenA = a?.length ?? 0;
  const lenB = b?.length ?? 0;
  if (lenA !== lenB) return false;
  if (!a || !b) return true;
  return JSON.stringify(a) === JSON.stringify(b);
}

function privateMessagesEqual(a: readonly PrivateMessage[], b: readonly PrivateMessage[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ma = a[i]!;
    const mb = b[i]!;
    if (
      ma.sequence !== mb.sequence ||
      ma.role !== mb.role ||
      ma.text !== mb.text ||
      ma.pending !== mb.pending ||
      ma.settled !== mb.settled ||
      ma.createdAt.getTime() !== mb.createdAt.getTime() ||
      !blocksEqual(ma.blocks, mb.blocks)
    ) {
      return false;
    }
  }
  return true;
}

function mergePrivateMessages(current: readonly PrivateMessage[], incoming: readonly PrivateMessage[]): PrivateMessage[] {
  const bySequence = new Map<number, PrivateMessage>();
  for (const message of current) bySequence.set(message.sequence, message);
  for (const message of incoming) bySequence.set(message.sequence, message);
  return Array.from(bySequence.values()).sort((a, b) => a.sequence - b.sequence);
}

function mergePublicMessages(
  current: readonly PublicMessage[],
  incoming: readonly PublicMessage[],
): { merged: PublicMessage[]; addedCount: number; changed: boolean } {
  if (incoming.length === 0) {
    return { merged: current as PublicMessage[], addedCount: 0, changed: false };
  }
  const bySequence = new Map<number, PublicMessage>();
  for (const message of current) bySequence.set(message.sequence, message);
  let addedCount = 0;
  let changed = false;
  for (const message of incoming) {
    const prev = bySequence.get(message.sequence);
    if (!prev) {
      addedCount += 1;
      changed = true;
      bySequence.set(message.sequence, message);
    } else if (
      prev.messageId !== message.messageId ||
      prev.text !== message.text ||
      prev.author !== message.author ||
      prev.kind !== message.kind ||
      prev.pending !== message.pending ||
      prev.settled !== message.settled ||
      !blocksEqual(prev.blocks, message.blocks)
    ) {
      changed = true;
      bySequence.set(message.sequence, message);
    }
  }
  if (!changed) {
    return { merged: current as PublicMessage[], addedCount: 0, changed: false };
  }
  const merged = Array.from(bySequence.values()).sort((a, b) => a.sequence - b.sequence);
  return { merged, addedCount, changed: true };
}

export type ConnectionHealth = 'online' | 'suspected' | 'offline';

function newRandomHex32(): string {
  let out = '';
  for (let i = 0; i < 32; i++) {
    out += Math.floor(Math.random() * 16).toString(16);
  }
  return out;
}

export function hasPendingWhisperUserMessage(
  messages: readonly PrivateMessage[],
  pending: { text: string; baseSequence?: number },
): boolean {
  const minSeq = pending.baseSequence ?? 0;
  const normalized = pending.text.trim();
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg) continue;
    if (msg.sequence <= minSeq) break;
    if (msg.role === 'user' && msg.text.trim() === normalized) {
      return true;
    }
  }
  return false;
}

export function isPendingWhisperConfirmed(
  messages: readonly PrivateMessage[],
  pending: { text: string; baseSequence?: number },
): boolean {
  const minSeq = pending.baseSequence ?? 0;
  const normalized = pending.text.trim();
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg) continue;
    if (msg.sequence <= minSeq) break;
    if (msg.role === 'user' && msg.text.trim() === normalized) {
      for (let j = i + 1; j < messages.length; j += 1) {
        if (messages[j]?.role === 'assistant') return true;
      }
    }
  }
  return false;
}

export interface PendingVoiceRecording {
  identity: TabletTaskIdentity;
  recordingId: string;
  recordingSeq: number;
}

export interface ComposerPrefill {
  id: number;
  target: 'talk' | 'whisper';
  cardId?: string;
  mentionHost?: boolean;
  quote?: {
    speakerName: string;
    text: string;
  };
  /** 按住说写好的话，接在草稿后面；原声还在就一起带上 */
  text?: string;
  voice?: PendingVoiceRecording | null;
}

export interface CardRelatedMessage {
  id: string;
  channel: 'talk' | 'whisper';
  sequence: number;
  text: string;
  createdAt: Date;
  /** 说话的人；自己说的不带 */
  speaker?: { roleId: string | null; name: string };
}

export { formatQuotedComposerDraft } from './readerNotes';

export class AppState {
  static readonly pollEveryMs = 2000;
  static readonly pollHealthySseMs = 10000;

  api: TabletApi | null = null;
  serverAddress = '';
  rolePageCount = 0;
  handbookImagePageCount = 0;
  handbookPageCount = 0;
  handbookErrata: Array<{ title: string; text: string }> = [];
  truthPageCount = 0;
  truthUnlocked = false;
  viewingTruthInHandbook = false;
  truthPage = 1;
  isAdmin = false;

  catalog: Catalog = emptyCatalog();
  book: RoleBook = emptyRoleBook();
  private talkReads = new TalkReadScope();
  get talkReadSignal(): AbortSignal { return this.talkReads.signal; }

  private _ui: TableUi = waitingTableUi();
  get ui(): TableUi { return this._ui; }
  set ui(next: TableUi) {
    const prev = this._ui;
    this._ui = next;
    if (prev.sessionId !== next.sessionId || prev.contentGeneration !== next.contentGeneration ||
        prev.phaseId !== next.phaseId || prev.revision !== next.revision) {
      this.talkReads.replace();
    }
  }
  messages: PublicMessage[] = [];
  streamingPublicMessage: { messageId: string; text: string } | null = null;
  whisperMessages: PrivateMessage[] = [];
  pendingWhisper: {
    requestId: string;
    text: string;
    attachedCardIds: string[];
    createdAt: Date;
    baseSequence?: number;
  } | null = null;
  streamingWhisper: { requestId: string; text: string } | null = null;
  private readonly confirmedWhisperRequests = new Set<string>();
  readonly readerNotes = new ReaderNotes();
  readonly personalBoard = new PersonalBoardStore(this.readerNotes);
  readonly personalTimeline = new PersonalTimelineStore();
  readonly appClipboard = new AppClipboard();
  readonly sharedBoardQueue = new SharedBoardPendingQueue();
  readonly sharedBoard = new SharedBoardStore({
    getEvents: async (afterSeq) => {
      if (!this.api || !this.online) return { status: 0, body: null };
      return this.api.getSharedBoardEvents(afterSeq);
    },
    postEvent: async (payload) => {
      if (!this.api || !this.online) return { status: 0, body: null };
      return this.api.postSharedBoardEvent(payload);
    },
    postPresence: async (payload) => {
      if (!this.api || !this.online) return { status: 0, body: null };
      return this.api.postSharedBoardPresence(payload);
    },
  });
  personalBoardOpen = false;
  /** 全局「手指书写」开关（读本与时间线共用） */
  fingerWriting = false;
  pendingComposerPrefill: ComposerPrefill | null = null;
  private composerPrefillSeq = 0;
  readonly cardViews = new Map<string, CardViewState>();
  private readonly lastServerCardViews = new Map<string, CardViewState>();
  private readonly cardViewLocalSeq = new Map<string, number>();
  private readonly queuedCardViewIntents = new Map<string, CardViewIntent>();
  private readonly inFlightCardViewWorkers = new Map<string, Promise<void>>();
  private inspections?: CardInspectionQueue;
  cardInspectionRevision = 0;
  private cardViewEpoch = 0;
  private nextSequence = 0;
  private _sessionId: string | null = null;
  private _generation: number | null = null;
  private readingProgress: ReadingProgressSync | null = null;

  pencilToolPickerVisible = false;

  scratchpadPageCount = 1;
  scratchpadPage = 1;
  private readonly scratchpadStyles = new Map<number, DraftPaperStyle>();
  private scratchpadEpoch = 0;
  private scratchpadBoundScope: string | null = null;
  releasedSeatNotice: string | null = null;
  releasedRoleId: string | null = null;

  meAvatar: AvatarChoice = { kind: 'default' };
  hostAvatar: AvatarChoice = { kind: 'default' };
  avatarBusy = false;
  avatarError: string | null = null;
  private avatarsLoaded = false;
  private avatarLegacyUnsupported = false;
  private avatarHealInFlight = false;
  private lastAvatarHealAttemptAt = 0;

  constructor() {
    this.sharedBoard.subscribe(() => this.notify());
    this.sharedBoardQueue.setDeliveryHandler((item) => {
      return this.sharedBoard.ingestPendingQueueItem(item) !== null;
    });
    void this.ensureAvatarsLoaded();
  }

  private avatarContext(target: AvatarTarget): AvatarValidationContext {
    const roles = this.catalog.roles;
    return {
      target,
      sessionId: this.catalog.sessionId,
      generation: this.catalog.generation,
      myRoleId: this.catalog.mine ?? this.myRoleId,
      roles,
      useSeatPhotos: shouldUseSeatPhotos(roles),
    };
  }

  get effectiveMeAvatar(): AvatarChoice {
    return normalizeAvatarChoice(this.meAvatar, this.avatarContext('me'));
  }

  get effectiveHostAvatar(): AvatarChoice {
    return normalizeAvatarChoice(this.hostAvatar, this.avatarContext('host'));
  }

  async ensureAvatarsLoaded(): Promise<void> {
    if (this.avatarsLoaded) return;
    this.avatarsLoaded = true;
    try {
      const [me, host] = await Promise.all([
        loadStoredAvatarChoice('me'),
        loadStoredAvatarChoice('host'),
      ]);
      let changed = false;
      if (!avatarChoiceEquals(this.meAvatar, me)) {
        this.meAvatar = me;
        changed = true;
      }
      if (!avatarChoiceEquals(this.hostAvatar, host)) {
        this.hostAvatar = host;
        changed = true;
      }
      if (changed) this.notify();
    } catch {
      // ignore storage read failures
    }
  }

  clearAvatarError(): void {
    if (this.avatarError !== null) {
      this.avatarError = null;
      this.notify();
    }
  }

  async selectAvatarChoice(target: AvatarTarget, rawChoice: AvatarChoice): Promise<boolean> {
    if (this.avatarBusy) return false;
    this.avatarBusy = true;
    this.avatarError = null;
    this.notify();
    try {
      let choice = rawChoice;
      const oldChoice = target === 'me' ? this.meAvatar : this.hostAvatar;
      const otherChoice = target === 'me' ? this.hostAvatar : this.meAvatar;

      if (target === 'me' && this.online && this.catalog.mine && this.api) {
        const res = await uploadAvatarChoice(this.api, choice);
        if (!res.ok) {
          this.avatarError = res.message;
          return false;
        }
        if (res.legacyUnsupported) {
          this.avatarLegacyUnsupported = true;
        } else if (res.sha256 && choice.kind === 'photo') {
          choice = { ...choice, sha256: res.sha256 };
        }
      }

      await saveStoredAvatarChoice(target, choice);
      if (target === 'me') {
        this.meAvatar = choice;
      } else {
        this.hostAvatar = choice;
      }
      if (oldChoice.kind === 'photo' && (choice.kind !== 'photo' || choice.localUri !== oldChoice.localUri)) {
        deleteLocalPhotoIfUnused(oldChoice.localUri, otherChoice);
      }
      return true;
    } catch {
      this.avatarError = '头像保存失败，请重试';
      return false;
    } finally {
      this.avatarBusy = false;
      this.notify();
    }
  }

  async pickAvatarFromLibrary(target: AvatarTarget): Promise<boolean> {
    if (this.avatarBusy) return false;
    this.avatarBusy = true;
    this.avatarError = null;
    this.notify();
    let newLocalUri: string | null = null;
    try {
      const picked = await pickAndPersistAvatarPhoto(target);
      if (picked.status === 'cancelled') {
        return false;
      }
      if (picked.status === 'error') {
        this.avatarError = picked.message;
        return false;
      }

      newLocalUri = picked.localUri;
      let choice: AvatarChoice = { kind: 'photo', localUri: picked.localUri, sha256: null };
      const oldChoice = target === 'me' ? this.meAvatar : this.hostAvatar;
      const otherChoice = target === 'me' ? this.hostAvatar : this.meAvatar;

      if (target === 'me' && this.online && this.catalog.mine && this.api) {
        const res = await uploadAvatarChoice(this.api, choice);
        if (!res.ok) {
          deleteLocalPhotoIfUnused(newLocalUri, otherChoice);
          this.avatarError = res.message;
          return false;
        }
        if (res.legacyUnsupported) {
          this.avatarLegacyUnsupported = true;
        } else if (res.sha256) {
          choice = { ...choice, sha256: res.sha256 };
        }
      }

      await saveStoredAvatarChoice(target, choice);
      if (target === 'me') {
        this.meAvatar = choice;
      } else {
        this.hostAvatar = choice;
      }
      if (oldChoice.kind === 'photo' && oldChoice.localUri !== choice.localUri) {
        deleteLocalPhotoIfUnused(oldChoice.localUri, otherChoice);
      }
      return true;
    } catch {
      if (newLocalUri) {
        const otherChoice = target === 'me' ? this.hostAvatar : this.meAvatar;
        deleteLocalPhotoIfUnused(newLocalUri, otherChoice);
      }
      this.avatarError = '头像保存失败，请重试';
      return false;
    } finally {
      this.avatarBusy = false;
      this.notify();
    }
  }

  async resetAvatar(target: AvatarTarget): Promise<boolean> {
    return this.selectAvatarChoice(target, { kind: 'default' });
  }

  private maybeHealMyAvatar(): void {
    const api = this.api;
    const myRoleId = this.catalog.mine;
    if (!api || !myRoleId || !this.online || this.avatarBusy || this.avatarHealInFlight || this.avatarLegacyUnsupported) {
      return;
    }
    const ctx = this.avatarContext('me');
    const normalized = normalizeAvatarChoice(this.meAvatar, ctx);
    if (!avatarChoiceEquals(this.meAvatar, normalized) && this.meAvatar.kind === 'role') {
      // 当前局或当前角色已变更，清理失效的角色头像选择。
      this.meAvatar = normalized;
      void saveStoredAvatarChoice('me', normalized);
    }
    if (
      !shouldHealMyAvatar({
        online: this.online,
        myRoleId,
        meChoice: normalized,
        catalogAvatars: this.catalog.avatars,
        ctx,
      })
    ) {
      return;
    }
    const now = Date.now();
    if (now - this.lastAvatarHealAttemptAt < 15_000) return;
    this.lastAvatarHealAttemptAt = now;
    this.avatarHealInFlight = true;
    void uploadAvatarChoice(api, normalized)
      .then((res) => {
        if (this.api !== api) return;
        if (res.ok) {
          if (res.legacyUnsupported) {
            this.avatarLegacyUnsupported = true;
          } else if (
            res.sha256 &&
            normalized.kind === 'photo' &&
            normalized.sha256 !== res.sha256 &&
            avatarChoiceEquals(this.meAvatar, normalized)
          ) {
            const updated: AvatarChoice = { ...normalized, sha256: res.sha256 };
            this.meAvatar = updated;
            void saveStoredAvatarChoice('me', updated);
            this.notify();
          }
        }
      })
      .finally(() => {
        this.avatarHealInFlight = false;
      });
  }

  setReleasedNotice(notice: string | null, roleId: string | null = null): void {
    this.releasedSeatNotice = notice;
    this.releasedRoleId = roleId;
    this.notify();
  }

  stage: Stage = 'connect';
  private readySeatsTimer: ReturnType<typeof setTimeout> | null = null;
  private waitingSeatKey: string | null = null;
  private passedSeatKey: string | null = null;
  private seatHold: { role: string; token: string; api: TabletApi } | null = null;

  startSeatHold(role: string): void {
    const api = this.api;
    if (!api || this.seatHold || this.stage !== 'pickRole' || this.claiming || !this.ownsOrFree(role)) return;
    const token = Date.now().toString(36) + Math.random().toString(36).slice(2);
    this.seatHold = { role, token, api };
    void api.post('/tablet/seat-hold?active=true&token=' + token + '&roleId=' + encodeURIComponent(role), undefined, 1400).catch(() => {});
  }

  stopSeatHold(): void {
    const hold = this.seatHold;
    if (!hold) return;
    this.seatHold = null;
    void hold.api.post('/tablet/seat-hold?active=false&token=' + hold.token + '&roleId=' + encodeURIComponent(hold.role), undefined, 1400).catch(() => {});
  }

  private clearWaitingSeats(): void {
    if (this.readySeatsTimer !== null) clearTimeout(this.readySeatsTimer);
    this.readySeatsTimer = null;
    this.waitingSeatKey = null;
    this.stopSeatHold();
  }

  private seatKey(catalog: Catalog, role: string, epoch = catalog.taskIdentity?.claimEpoch): string {
    return JSON.stringify([this.api?.device, catalog.sessionId || [this.api?.base, catalog.storyTitle, catalog.generation], role, epoch ?? 0]);
  }

  get seatsFull(): boolean {
    return this.catalog.roles.length > 0 && this.catalog.roles.every(r => this.catalog.claimedRoles.has(r.roleId));
  }

  private waitForSeats(role: string, key: string): void {
    if (this.waitingSeatKey !== key) {
      this.clearWaitingSeats();
      if (this.stage === 'inGame' || this.stage === 'downloading') {
        const saved = this.confirmedReaderCatalog;
        this.resetReaderAuthorization(true);
        this.confirmedReaderCatalog = saved;
      }
    }
    this.myRoleId = role;
    this.waitingSeatKey = key;
    this.bookReloadPending = false;
    this.recomputeStage();
    if (!this.seatsFull) {
      if (this.readySeatsTimer !== null) clearTimeout(this.readySeatsTimer);
      this.readySeatsTimer = null;
    } else if (this.readySeatsTimer === null) {
      this.readySeatsTimer = setTimeout(() => {
        this.readySeatsTimer = null;
        if (this.seatsFull && this.waitingSeatKey === key) void this.continueFromSeats();
      }, 900);
    }
  }

  get waitingForSeats(): boolean {
    return this.waitingSeatKey !== null;
  }

  async continueFromSeats(): Promise<void> {
    const key = this.waitingSeatKey;
    if (!this.waitingForSeats || !key || this.passedSeatKey === key) return;
    this.passedSeatKey = key;
    await setPref('localdm.admittedSeat', key);
    if (this.waitingSeatKey !== key) return;
    if (this.pollingForTransport === this.transportToken) this.liveRefreshPending = true;
    else await this.poll();
  }

  private _myRoleId: string | null = null;
  private taskRoleEpoch = 0;

  get myRoleId(): string | null {
    return this._myRoleId;
  }

  set myRoleId(role: string | null) {
    if (role !== this._myRoleId) {
      this.talkReads.replace();
      this.clearWaitingSeats();
      if (this._myRoleId && this.readerCacheIdentity) {
        // 角色页 URL 在换人前后相同；不能等下一轮网络请求才撤销上一个角色的本地授权。
        const catalog = this.confirmedReaderCatalog;
        this.resetReaderAuthorization(true);
        this.confirmedReaderCatalog = catalog;
      }
      this.taskRoleEpoch += 1;
      this.whisperMessages = [];
      this.pendingWhisper = null;
      this.streamingWhisper = null;
      this.unreadWhisper = 0;
      this.readingProgress = null;
    }
    this._myRoleId = role;
    if (!role && this.section === 'whisper') {
      this.section = 'talk';
    }
  }

  // 即使释放后重新认领同一角色，或传输层轮换关闭旧客户端，先前启动的任务也不得恢复有效。
  get taskIdentityEpoch(): number {
    return this.connectToken + this.transportToken + this.taskRoleEpoch;
  }

  section: Section = 'book';
  page = 1;
  handbookPage = 1;
  openedPages = 0;
  immersive = false;
  readerJumpOpen = false;
  readerPenOpen = false;

  night: NightMode = 'dim';
  themePref: ThemeModePref = 'dark';
  glassStyle: GlassStylePref = 'regular';
  readingLayout: 'orig' | 'fit' | 'spread' | 'one' = 'orig';
  paperTone: 'orig' | 'eye' | 'soft' | 'dark' | 'night' = 'orig';
  paperToneExplicit = false;
  flipMode: 'slide' | 'tap' = 'slide';
  trimMargins = true;
  turnMode: 'book' | 'swap' = 'book';
  tapToFlip = false;
  motionEnabled = true;

  resolvePaperTone(isDark: boolean): 'orig' | 'eye' | 'soft' | 'night' {
    if (this.paperTone === 'dark' || this.paperTone === 'night') return 'night';
    if (this.paperTone === 'eye') return 'eye';
    if (this.paperTone === 'soft') return 'soft';
    return isDark && !this.paperToneExplicit ? 'soft' : 'orig';
  }

  get preferTwoPages(): boolean {
    return this.readingLayout !== 'one' && this.readingLayout !== 'fit';
  }

  private _connectionHealth: ConnectionHealth = 'online';
  consecutiveControlFailures = 0;
  disconnectCount = 0;
  lastRetryDelayMs = 0;
  reconnectAttempt = 0;
  debugLastPollError: unknown = null;
  hostSpeaking = false;
  hostPaused = false;
  hostBusy = false;
  hostMentionOnly = false;
  /** 正在等主持人回应的人，按先后排，含正在被回应的那位 */
  hostAsking: readonly string[] = [];
  pendingMentionToast: string | null = null;
  private seenMentionMessageKeys = new Set<string>();
  linkFailure: LinkFailure | null = null;

  get connectionHealth(): ConnectionHealth {
    return this._connectionHealth;
  }

  get online(): boolean {
    return this._connectionHealth !== 'offline';
  }

  set online(value: boolean) {
    this._connectionHealth = value ? 'online' : 'offline';
    if (!value) {
      this.pendingWhisper = null;
      this.streamingWhisper = null;
    }
  }

  get disconnectReason(): string | null {
    if (this.online) return null;
    return describeLinkFailure(this.linkFailure, this.debugLastPollError);
  }

  readerCache: OfflineReaderCache = new OfflineReaderCache();
  /** 当前生效的离线清单；null 表示台电脑不支持清单接口，走旧的逐条 HEAD 逻辑。 */
  readerManifest: ReaderManifest | null = null;
  private readerManifestKey: string | null = null;
  private readerTransition: Promise<void> = Promise.resolve();
  private confirmedReaderBook: Record<string, unknown> | null = null;
  private confirmedReaderCatalog: Record<string, unknown> | null = null;
  readingStages: RoleReadingStagePlan | null = null;
  private readerCacheIdentity: string | null = null;
  /** 已查过下载清单的角色；没查过时路由先进下载页。 */
  private readerCacheSyncedRole: string | null = null;
  private readerCacheRevision: string | null = null;
  private readerCardVersions: string | null = null;
  private readerCardHashes = new Map<string, string>();
  private checkingReaderCache = false;
  private _readerAuthorizationPending = false;
  private readerCachePaths = new Set<string>();
  private readerCacheEpoch = 0;
  private autoDownloadEpoch = -1;
  private lastAutoDownloadAttemptAt = 0;
  openedKey: string | null = null;
  downloadSkipped = false;
  downloadDisabled = false;
  downloadStartedAt = 0;
  downloadTotalBytes = 0;
  downloadSpaceShortage: { requiredBytes: number; availableBytes: number; staleBytes: number } | null = null;
  downloadFailed = false;
  private downloadPathSizes = new Map<string, number>();
  private downloadPreferenceIdentity: string | null = null;
  // 两层缓存键：公开层「包标识+代次」，角色层「包标识+代次+角色」。
  private lastStoryKey: string | null = null;
  private publicPrefetchKey: string | null = null;
  private publicPrefetchEpoch = 0;
  private publicPrefetchBusy = false;
  private publicPrefetchTotal = 0;
  private publicPrefetchReadyPaths = new Set<string>();
  private roleLayerKey: string | null = null;
  private inGameLatchedRoleKey: string | null = null;

  private invalidateBothCacheLayers(): void {
    ++this.publicPrefetchEpoch;
    this.publicPrefetchKey = null;
    this.publicPrefetchBusy = false;
    this.publicPrefetchTotal = 0;
    this.publicPrefetchReadyPaths.clear();
    this.roleLayerKey = null;
    this.resetReaderAuthorization(true);
  }

  /**
   * 公开层后台预取（规格第 1/4 节，选项「甲」）：
   * 在 opened / pickRole 阶段悄悄下载封面、手册页和普通线索卡，写入同一内容寻址缓存。
   * 认领角色后角色层清单 activate 直接命中这些条目，不再重复下载。
   */
  private async prefetchPublicLayer(client: TabletApi): Promise<void> {
    if (this.api !== client || !this.online || this.catalog.storyState !== 'Ready') return;
    const key = publicCacheKey(this.catalog);
    if (!key || key === '|0') return;
    if (this.publicPrefetchBusy && this.publicPrefetchKey === key) return;
    if (this.publicPrefetchKey === key && this.publicPrefetchTotal > 0 && this.publicPrefetchReadyPaths.size >= this.publicPrefetchTotal) {
      return;
    }
    const epoch = ++this.publicPrefetchEpoch;
    this.publicPrefetchKey = key;
    this.publicPrefetchBusy = true;
    try {
      const response = await client.get('/tablet/reader/public-manifest', 8000);
      if (epoch !== this.publicPrefetchEpoch || this.api !== client || this.catalog.storyState !== 'Ready') return;
      if (response.status !== 200) return;
      const manifest: PublicReaderManifest | null = parsePublicReaderManifest(JSON.parse(await response.text()));
      if (!manifest || epoch !== this.publicPrefetchEpoch || this.api !== client) return;
      this.publicPrefetchTotal = manifest.items.length;
      for (const item of manifest.items) {
        if (epoch !== this.publicPrefetchEpoch || this.api !== client || !this.online) return;
        if (this.publicPrefetchReadyPaths.has(item.path)) continue;
        if (await this.readerCache.hasStoredEntry(item.path, item.version)) {
          this.publicPrefetchReadyPaths.add(item.path);
          continue;
        }
        try {
          const assetRes = await client.get(item.path, 15000);
          if (epoch !== this.publicPrefetchEpoch || this.api !== client) return;
          if (assetRes.status === 200) {
            const bytes = new Uint8Array(await assetRes.arrayBuffer());
            if (await this.readerCache.storePublicEntry(item.path, item.version, bytes)) {
              this.publicPrefetchReadyPaths.add(item.path);
            }
          }
        } catch {
          // 后台预取单项失败不阻断选角，进入下载页时会由角色层补齐。
        }
      }
    } catch {
      // 旧电脑没有 public-manifest 或临时网络错误：静默忽略，认领后照常走完整清单。
    } finally {
      if (epoch === this.publicPrefetchEpoch) {
        this.publicPrefetchBusy = false;
      }
    }
  }

  /**
   * 唯一写入 stage 的入口：所有开局阶段转换都由 routeFor 从快照与本机事实推导。
   */
  private recomputeStage(): void {
    const activeRoleKey = this.catalog.mine
      ? roleCacheKey(
          {
            packageId: this.catalog.packageId,
            storyId: this.catalog.storyId,
            storyTitle: this.catalog.storyTitle,
            generation: this.catalog.generation,
          },
          this.catalog.mine,
        )
      : null;
    if (!activeRoleKey || (this.inGameLatchedRoleKey && this.inGameLatchedRoleKey !== activeRoleKey)) {
      this.inGameLatchedRoleKey = null;
    }
    this.stage = routeFor(
      {
        storyState: this.catalog.storyState,
        mine: this.catalog.mine,
        storyTitle: this.catalog.storyTitle,
        sessionId: this.catalog.sessionId,
        generation: this.catalog.generation,
        packageId: this.catalog.packageId,
        storyId: this.catalog.storyId,
        sessionStarted: this.catalog.sessionStarted,
      },
      {
        connected: this.api !== null,
        isAdmin: this.isAdmin,
        openedKey: this.openedKey,
        readerSnapshotRestored: this.readerSnapshotRestored,
        downloadSkipped: this.downloadSkipped,
        downloadDisabled: this.downloadDisabled,
        readerCacheAvailable: this.readerCacheAvailable,
        readerCachePending: this.myRoleId !== null && !this.readerCacheAvailable && this.readerCacheSyncedRole !== this.myRoleId,
        cacheComplete: this.readerCache.complete,
        myRoleId: this.myRoleId,
        waitingForSeats: this.waitingSeatKey !== null,
        inGameLatched: activeRoleKey !== null && this.inGameLatchedRoleKey === activeRoleKey,
      },
    );
    if (this.stage === 'inGame' && activeRoleKey !== null) {
      this.inGameLatchedRoleKey = activeRoleKey;
    }
  }

  skipDownload(): void {
    this.downloadSkipped = true;
    this.recomputeStage();
    this.notify();
  }

  /** 清掉以前的剧本腾地方，然后接着下这一本。 */
  async clearOldStories(): Promise<void> {
    await this.readerCache.removeStale();
    await this.restartReaderDownload();
  }

  async restartReaderDownload(): Promise<void> {
    this.inGameLatchedRoleKey = null;
    this.downloadDisabled = false;
    this.downloadSkipped = false;
    this.downloadSpaceShortage = null;
    this.downloadFailed = false;
    this.recomputeStage();
    if (!this.online && this.api) {
      await this.poll();
      if (!this.online) return;
    }
    if (this.readerCacheIdentity) await setPref(`localdm.downloadDisabled.${this.readerCacheIdentity}`, 'false');
    this.notify();
    if (this.api && !this.readerCache.total && (this.stage === 'inGame' || this.stage === 'downloading')) {
      await this.syncReaderCache(this.api, true);
    }
    await this.prepareReaderCache();
  }

  /** 仅用于网页截图/录屏对比，填充 4 种下载页演示状态。 */
  applyDownloadShowcase(mode: 'running' | 'space' | 'done' | 'offline'): void {
    this.readerCacheIdentity = 'demo-download';
    this.downloadSkipped = false;
    this.downloadDisabled = false;
    this.downloadSpaceShortage = null;
    this.downloadFailed = false;
    this.downloadStartedAt = Date.now() - 8000;
    const paths = [
      ...Array.from({ length: 15 }, (_, i) => `/tablet/role/role-3/page/${i + 1}`),
      ...Array.from({ length: 10 }, (_, i) => `/tablet/handbook/page/${i + 1}`),
      ...Array.from({ length: 8 }, (_, i) => `/tablet/truth/page/${i + 1}`),
      ...Array.from({ length: 24 }, (_, i) => `/tablet/cards/card-${i + 1}/front`),
    ];
    const perItem = 512 * 1024;
    this.downloadTotalBytes = paths.length * perItem;
    if (mode === 'done') {
      this.online = true;
      this.readerCache.seedShowcase(paths, paths.length, perItem, { busy: false, error: null });
    } else if (mode === 'space') {
      this.online = true;
      this.readerCache.seedShowcase(paths, 0, perItem, { busy: false, error: null });
      this.downloadSpaceShortage = {
        requiredBytes: 84 * 1024 * 1024,
        availableBytes: 38 * 1024 * 1024,
        staleBytes: 380 * 1024 * 1024,
      };
    } else if (mode === 'offline') {
      this.online = false;
      this.downloadFailed = true;
      this.readerCache.seedShowcase(paths, 20, perItem, { busy: false, error: '和电脑断开了，请重试。' });
    } else {
      this.online = true;
      this.readerCache.seedShowcase(paths, 26, perItem, { busy: true, error: null });
    }
  }
  private catalogConfirmedSinceConnect = false;
  private readerSnapshotRestored = false;

  private _demoCardsPrepared: number | null = null;
  private _demoCardsToPrepare: number | null = null;

  get networkImageVersion(): string {
    return `${this.catalog.storyTitle}|${this.catalog.generation}|${this.catalog.sessionId ?? this._sessionId}|${this.myRoleId}`;
  }

  get cardsPrepared(): number {
    return this._demoCardsPrepared ?? readerCacheProgress(this.readerCache.authorizedPaths, this.readerCache.readyPaths).cards.ready;
  }

  set cardsPrepared(v: number) {
    this._demoCardsPrepared = v;
  }

  get cardsToPrepare(): number {
    return this._demoCardsToPrepare ?? readerCacheProgress(this.readerCache.authorizedPaths, this.readerCache.readyPaths).cards.total;
  }

  set cardsToPrepare(v: number) {
    this._demoCardsToPrepare = v;
  }
  unreadTalk = 0;
  /** 私聊里的未读条数：DM 主动私发时只点红点，不强弹遮住当前阅读。 */
  unreadWhisper = 0;
  hasNewCards = false;
  nextClaimTaken = false;
  pendingToast: string | null = null;
  claiming = false;
  showDemoMode = false;

  // UI 抽屉开关状态
  readingSheetOpen = false;
  downloadDetailOpen = false;
  phaseSheetOpen = false;
  roleSheetOpen = false;
  cardViewerOpen = false;
  fullscreenCardId: string | null = null;
  pendingFocusCardId: string | null = null;
  pendingFocusMessage: { channel: 'talk' | 'whisper'; sequence: number } | null = null;
  fullscreenReaderPage: { kind: 'role' | 'handbook' | 'truth'; page: number } | null = null;

  private liveEvents: LiveEvents | null = null;
  private liveRefreshPending = false;
  private previewInterrupted = false;
  private sseConnected = false;
  private static readonly RESYNC_TOAST_THRESHOLD = 4;
  private static readonly RESYNC_RETRY_MS = 200;
  private static readonly RESYNC_TOAST_MESSAGE = '对局身份已变化，正在重新同步；若持续出现，请同时升级电脑和平板';
  private poller: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private resyncRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private consecutiveResyncCount = 0;
  private pollIntervalMs = AppState.pollEveryMs;
  private connectToken = 0;
  private transportToken = 0;
  private pollingForTransport: number | null = null;
  private whisperRefreshPending = false;
  private whisperBackoffMs = 0;
  private whisperNextRetryAt = 0;
  private whisperCursorResetPending = false;
  private bookReloadPending = false;
  private readonly listeners = new Set<() => void>();
  private fetchFactory: (() => FetchLike | undefined) | null = null;
  private liveConnector: LiveEventsConnector | undefined;
  private rng: () => number = Math.random;
  private _version = 0;

  get isSseConnected(): boolean {
    return this.sseConnected;
  }

  get currentPollIntervalMs(): number {
    return this.poller ? this.pollIntervalMs : 0;
  }

  get version(): number {
    return this._version;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  notify(): void {
    this._version += 1;
    for (const l of this.listeners) {
      l();
    }
  }

  setTestTransport(opts: { fetchFn?: FetchLike; liveConnector?: LiveEventsConnector; rng?: () => number }): void {
    this.fetchFactory = () => opts.fetchFn;
    this.liveConnector = opts.liveConnector;
    if (opts.rng) {
      this.rng = opts.rng;
    }
  }

  setResilienceOptions(opts: { rng?: () => number }): void {
    if (opts.rng) {
      this.rng = opts.rng;
    }
  }

  computeReconnectDelayMs(attempt = this.reconnectAttempt, health: ConnectionHealth = this._connectionHealth): number {
    if (health === 'suspected') {
      return computeJitteredBackoffMs({
        attempt: Math.max(1, attempt),
        baseMs: 350,
        maxMs: 1200,
        rng: this.rng,
      });
    }
    return computeJitteredBackoffMs({
      attempt: Math.max(1, attempt),
      baseMs: 500,
      maxMs: 8000,
      rng: this.rng,
    });
  }

  private clearRetryTimer(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.resyncRetryTimer) {
      clearTimeout(this.resyncRetryTimer);
      this.resyncRetryTimer = null;
    }
  }

  private scheduleResyncRetry(api: TabletApi): void {
    if (this.resyncRetryTimer) {
      clearTimeout(this.resyncRetryTimer);
      this.resyncRetryTimer = null;
    }
    if (this.api !== api || this.stage === 'connect') return;
    const expectedToken = this.connectToken;
    const expectedTransport = this.transportToken;
    this.resyncRetryTimer = setTimeout(() => {
      this.resyncRetryTimer = null;
      if (
        this.api === api &&
        this.connectToken === expectedToken &&
        this.transportToken === expectedTransport &&
        this.stage !== 'connect'
      ) {
        void this.poll();
      }
    }, AppState.RESYNC_RETRY_MS);
  }

  private handleTransientResync(api: TabletApi, transitioning: boolean): void {
    this.consecutiveResyncCount += 1;
    const shouldAlert = !transitioning && this.consecutiveResyncCount >= AppState.RESYNC_TOAST_THRESHOLD;
    this.requestTableResync(!shouldAlert);
    this.scheduleResyncRetry(api);
  }

  private scheduleControlRetry(api: TabletApi): void {
    this.clearRetryTimer();
    if (this.api !== api || this.stage === 'connect') return;
    const delayMs = this.computeReconnectDelayMs(this.reconnectAttempt, this._connectionHealth);
    this.lastRetryDelayMs = delayMs;
    const expectedToken = this.connectToken;
    const expectedTransport = this.transportToken;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (
        this.api === api &&
        this.connectToken === expectedToken &&
        this.transportToken === expectedTransport &&
        this.stage !== 'connect'
      ) {
        void this.poll();
      }
    }, delayMs);
  }

  private recordControlFailure(error: unknown, api: TabletApi): void {
    this.debugLastPollError = error;
    this.linkFailure = classifyLinkFailure(error);
    this.reconnectAttempt += 1;
    this.consecutiveControlFailures += 1;
    const wasOnline = this.online;
    if (this._connectionHealth !== 'offline') {
      if (this.consecutiveControlFailures >= 3) {
        this._connectionHealth = 'offline';
        this.pendingWhisper = null;
        this.streamingWhisper = null;
        this.disconnectCount += 1;
        this.readerCache.cancel();
        sharedImageLoadScheduler.cancelScope('cache-prepare');
      } else {
        this._connectionHealth = 'suspected';
      }
    }
    this.notify();
    let activeApi = api;
    if (
      this.reconnectAttempt >= 2 &&
      this.reconnectAttempt % 3 === 2 &&
      this.serverAddress.length > 0 &&
      api === this.api
    ) {
      const rotated = new TabletApi(
        api.base,
        api.device,
        this.fetchFactory?.() ?? null,
        api.secret,
      );
      this.api = rotated;
      api.close();
      ++this.transportToken;
      activeApi = rotated;
    }
    if (wasOnline || this.poller !== null || this.stage !== 'connect') {
      this.scheduleControlRetry(activeApi);
    }
  }

  async ping(): Promise<boolean> {
    const api = this.api;
    const token = this.connectToken;
    const transport = this.transportToken;
    if (!api) return false;
    try {
      const response = await api.ping(3000);
      if (token !== this.connectToken || transport !== this.transportToken || api !== this.api) return false;
      if (response.status === 404) {
        return this.online;
      }
      if (response.status >= 500 || response.status === 0) {
        throw new TabletApiError('other', `ping ${response.status}`);
      }
      const prevHealth = this._connectionHealth;
      this.linkFailure = null;
      this.reconnectAttempt = 0;
      this.consecutiveControlFailures = 0;
      this.debugLastPollError = null;
      this.clearRetryTimer();
      this._connectionHealth = 'online';
      if (prevHealth !== 'online') {
        if (this.stage === 'inGame' || this.stage === 'downloading') {
          void this.sharedBoard.syncFromServer().then(() => this.sharedBoard.flushPendingOps());
        }
        this.notify();
      }
      return true;
    } catch (error) {
      if (token !== this.connectToken || transport !== this.transportToken || api !== this.api) return false;
      this.recordControlFailure(error, api);
      return false;
    }
  }

  get sessionId(): string | null {
    return this._sessionId;
  }

  get generation(): number | null {
    return this._generation;
  }

  get pencilSessionKey(): string {
    return `${this._sessionId ?? 'prototype-session'}_${this._generation ?? this.catalog.generation}`;
  }

  get pencilRoleKey(): string {
    return this.myRoleId ?? this.catalog.mine ?? 'prototype-role';
  }

  get myRole(): Role | null {
    if (!this.myRoleId) return null;
    return this.catalog.roles.find((r) => r.roleId === this.myRoleId) ?? null;
  }

  get readerAuthorizationPending(): boolean {
    return this._readerAuthorizationPending;
  }

  get readerCacheBusy(): boolean {
    return this.readerCache.busy || this.checkingReaderCache;
  }

  get readerCacheAvailable(): boolean {
    return this.readerCacheIdentity !== null;
  }

  get readerCacheCanPrepare(): boolean {
    return (this.stage === 'inGame' || this.stage === 'downloading') && this.online && this.api !== null && this.readerCacheAvailable && !this._readerAuthorizationPending;
  }

  /** 总进度百分比：大小齐全按字节算，不齐按份数算，任何时候都有值。 */
  get downloadPercent(): number {
    if (this.readerCache.total === 0) return 0;
    if (this.readerCache.complete) return 100;
    if (this.downloadTotalBytes > 0) {
      return Math.min(99, Math.round((this.readerCache.usedBytes / this.downloadTotalBytes) * 100));
    }
    return Math.min(99, Math.round((this.readerCache.ready / this.readerCache.total) * 100));
  }

  /** 进了游戏但还没存完：顶部留一条小进度条，下完自动消失。 */
  get downloadBannerVisible(): boolean {
    return this.stage === 'inGame' &&
      this.readerCacheAvailable &&
      !this.downloadDisabled &&
      this.readerCache.total > 0 &&
      !this.readerCache.complete &&
      !this.showDemoMode;
  }

  /** 下载断了（断线或出错）：顶部改显示「下载中断，点这里重试」。 */
  get downloadInterrupted(): boolean {
    if (this.readerCache.complete) return false;
    return this.downloadFailed || this.readerCache.lastError !== null ||
      !this.online || this.downloadSpaceShortage !== null;
  }

  get linkFailureText(): string {
    const at = this.serverAddress;
    const isIos = Platform.OS === 'ios';
    switch (this.linkFailure) {
      case 'timeout':
        return '电脑 6 秒没回应（可能正忙或 Wi-Fi 不稳），正在自动重试。一直这样：看电脑上软件是否还开着。';
      case 'refused':
        return `${at} 上的平板服务没开。请确认电脑上软件开着；电脑左下角平板入口显示的地址和 ${at} 不一样时，点「换电脑」重新扫码。`;
      case 'unreachable':
        return isIos
          ? `找不到 ${at}。请确认平板和电脑连同一个 Wi-Fi，并在 iPad「设置 · 隐私与安全性 · 本地网络」里打开本地网络权限。`
          : `找不到 ${at}。请确认平板和电脑连同一个 Wi-Fi（电脑开了热点时连电脑热点）。`;
      case 'notLocalDm':
        return `${at} 不是本软件的平板服务，可能地址变了。请重新扫电脑上的二维码。`;
      default:
        return isIos
          ? `连不上 ${at}。请确认同一 Wi-Fi，并在 iPad「设置 · 隐私与安全性 · 本地网络」里打开权限，或重新扫码。`
          : `连不上 ${at}。请确认平板和电脑在同一 Wi-Fi，或重新扫码。`;
    }
  }

  scratchpadStyleFor(pageNum: number): DraftPaperStyle {
    return this.scratchpadStyles.get(pageNum) ?? 'blank';
  }

  private scratchpadStorageKey(): string | null {
    const session = this._sessionId ?? this.catalog.sessionId;
    const role = this.myRoleId ?? this.catalog.mine;
    if (!session || !role) return null;
    return `localdm.scratchpad.v1.${encodeURIComponent(session)}.${this._generation ?? this.catalog.generation}.${encodeURIComponent(role)}`;
  }

  // 箭头属性：CardsScreen/TalkScreen/WhisperScreen 把它存进 ref 后当回调调（`ref.current?.(open)`），
  // 方法写法会丢 `this` 导致整页白屏。
  setCardViewerOpen = (open: boolean): void => {
    if (this.cardViewerOpen === open) return;
    this.cardViewerOpen = open;
    this.notify();
  };

  private async restoreScratchpad(): Promise<void> {
    const key = this.scratchpadStorageKey();
    if (!key) {
      this.scratchpadBoundScope = null;
      return;
    }
    if (key === this.scratchpadBoundScope) return;
    this.scratchpadBoundScope = key;
    const epoch = ++this.scratchpadEpoch;
    const raw = await getPref(key);
    if (epoch !== this.scratchpadEpoch || key !== this.scratchpadStorageKey() || !raw) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) return;
      const pageCount = parsed.pageCount;
      const page = parsed.page;
      this.scratchpadPageCount =
        typeof pageCount === 'number' && Number.isSafeInteger(pageCount)
          ? Math.max(1, pageCount)
          : 1;
      this.scratchpadPage =
        typeof page === 'number' && Number.isSafeInteger(page)
          ? Math.min(this.scratchpadPageCount, Math.max(1, page))
          : 1;
      this.scratchpadStyles.clear();
      if (Array.isArray(parsed.styles)) {
        for (const item of parsed.styles) {
          if (!Array.isArray(item)) continue;
          const [pageNumber, style] = item;
          if (
            typeof pageNumber === 'number' &&
            Number.isSafeInteger(pageNumber) &&
            pageNumber >= 1 &&
            pageNumber <= this.scratchpadPageCount &&
            isDraftPaperStyle(style)
          ) {
            this.scratchpadStyles.set(pageNumber, style);
          }
        }
      }
      this.notify();
    } catch {
      // Ignore corrupt local preferences and start with a blank draft.
    }
  }

  private saveScratchpad(): void {
    const key = this.scratchpadStorageKey();
    if (!key) return;
    void setPref(
      key,
      JSON.stringify({
        pageCount: this.scratchpadPageCount,
        page: this.scratchpadPage,
        styles: Array.from(this.scratchpadStyles.entries()),
      }),
    );
  }

  setPencilToolPickerVisible(visible: boolean): void {
    if (this.pencilToolPickerVisible === visible) return;
    this.pencilToolPickerVisible = visible;
    void PencilKitBridge.setToolPickerVisible(visible);
    this.notify();
  }

  addScratchpadPage(): number {
    this.scratchpadPageCount += 1;
    this.scratchpadPage = this.scratchpadPageCount;
    this.saveScratchpad();
    this.notify();
    return this.scratchpadPage;
  }

  setScratchpadPage(p: number): void {
    const next = Math.min(this.scratchpadPageCount, Math.max(1, p));
    if (this.scratchpadPage === next) return;
    this.scratchpadPage = next;
    this.saveScratchpad();
    this.notify();
  }

  setScratchpadStyle(pageNum: number, style: DraftPaperStyle): void {
    if (this.scratchpadStyles.get(pageNum) === style) return;
    this.scratchpadStyles.set(pageNum, style);
    this.saveScratchpad();
    this.notify();
  }

  resetScratchpad(): void {
    this.scratchpadBoundScope = null;
    this.scratchpadPageCount = 1;
    this.scratchpadPage = 1;
    this.scratchpadStyles.clear();
  }

  get boardIsolationScope(): BoardIsolationScope {
    return {
      sessionId: this._sessionId ?? 'prototype-session',
      generation: this._generation ?? this.catalog.generation ?? null,
      roleId: this.myRoleId ?? this.catalog.mine ?? 'prototype-role',
    };
  }

  setPersonalBoardOpen(open: boolean): void {
    if (this.personalBoardOpen === open) return;
    this.personalBoardOpen = open;
    this.notify();
  }

  setFingerWriting(enabled: boolean): void {
    if (this.fingerWriting === enabled) return;
    this.fingerWriting = enabled;
    this.notify();
  }

  private unbindBoardScopes(): void {
    void this.personalBoard.bind(null, null, null);
    void this.personalTimeline.bind(null, null, null);
    void this.sharedBoard.bind(null, null, null);
    this.appClipboard.clear();
    this.sharedBoardQueue.clear();
    this.personalBoardOpen = false;
  }

  async bindReaderNotes(): Promise<void> {
    const sessionId = this._sessionId ?? 'prototype-session';
    const roleId = this.myRoleId ?? this.catalog.mine ?? 'prototype-role';
    const generation = this._generation ?? this.catalog.generation;
    const scope: BoardIsolationScope = { sessionId, generation: generation ?? null, roleId };
    this.appClipboard.setScope(scope);
    this.sharedBoardQueue.setScope(scope);
    await Promise.all([
      this.readerNotes.bind(
        sessionId,
        roleId,
        this.api?.device ?? null,
        generation,
      ),
      this.personalBoard.bind(sessionId, roleId, generation),
      this.personalTimeline.bind(sessionId, roleId, generation),
      this.sharedBoard.bind(sessionId, roleId, generation),
      this.restoreScratchpad(),
    ]);
    const pendingFromReader = this.sharedBoardQueue.drain(scope);
    for (const item of pendingFromReader) {
      this.sharedBoard.ingestPendingQueueItem(item);
    }
    if (this.api && this.online && (this.stage === 'inGame' || this.stage === 'downloading')) {
      void this.sharedBoard.syncFromServer().then(() => this.sharedBoard.flushPendingOps());
    }
  }

  loadFixtures(): void {
    this.catalog = parseCatalog(FIXTURE_CATALOG);
    this.book = parseRoleBook(FIXTURE_ROLE_BOOK);
    this.ui = parseTableUi(FIXTURE_UI);
    const msgsRaw = Array.isArray(FIXTURE_PUBLIC.messages) ? FIXTURE_PUBLIC.messages : [];
    this.messages = msgsRaw.map((m) => parsePublicMessage(m as Record<string, unknown>));
    this.nextSequence = typeof FIXTURE_PUBLIC.nextSequence === 'number' ? FIXTURE_PUBLIC.nextSequence : 0;
    this.rolePageCount = Number(FIXTURE_ROLE_BOOK.sourcePageCount ?? 12);
    this.handbookImagePageCount = Number(FIXTURE_ROLE_BOOK.publicHandbookPageCount ?? 12);
    this.handbookErrata = [];
    this.handbookPageCount = this.handbookImagePageCount;
    this.truthUnlocked = FIXTURE_ROLE_BOOK.truthUnlocked === true;
    this.truthPageCount = this.truthUnlocked ? Number(FIXTURE_ROLE_BOOK.truthPageCount ?? 0) : 0;
    this.openedPages = Number(FIXTURE_ROLE_BOOK.openedPages ?? 2);
    this.page = 2;
    this.handbookPage = 4;
    this.cardViews.clear();
    for (const [k, v] of Object.entries(this.catalog.cardViews)) {
      this.cardViews.set(k, v);
    }
    this.notify();
  }

  async loadLocalPrefs(): Promise<void> {
    try {
      const nightPref = await getPref('localdm.nightMode');
      if (nightPref === 'off' || nightPref === 'dim' || nightPref === 'invert') {
        this.night = nightPref;
      }
      const theme = await getPref('localdm.themePref');
      if (theme === 'dark' || theme === 'light' || theme === 'system') {
        this.themePref = theme;
      }
      const glass = await getPref('localdm.glassStyle');
      if (glass === 'clear' || glass === 'regular' || glass === 'solid') {
        this.glassStyle = glass;
      }
      const readingLayout = await getPref('localdm.readingLayout');
      if (readingLayout === 'one' || readingLayout === 'fit') {
        this.readingLayout = 'one';
      } else if (readingLayout === 'spread' || readingLayout === 'orig') {
        this.readingLayout = 'spread';
      } else {
        this.readingLayout = 'orig';
      }
      const paperTone = await getPref('localdm.paperTone');
      const paperToneV3 = await getPref('localdm.paperToneV3');
      if (paperTone === 'dark' || paperTone === 'night') {
        this.paperTone = 'night';
        this.paperToneExplicit = true;
      } else if (paperTone === 'soft' || paperTone === 'eye') {
        this.paperTone = paperTone;
        this.paperToneExplicit = true;
      } else if (paperTone === 'orig') {
        if (paperToneV3 === '1') {
          this.paperTone = 'orig';
          this.paperToneExplicit = true;
        } else {
          this.paperTone = this.themePref === 'light' ? 'orig' : 'soft';
          this.paperToneExplicit = this.themePref === 'light';
        }
      }
      const flipMode = await getPref('localdm.flipMode');
      if (flipMode === 'slide' || flipMode === 'tap') {
        this.flipMode = flipMode;
      }
      const tapToFlipPref = await getPref('localdm.tapToFlip');
      if (tapToFlipPref === 'true') {
        this.tapToFlip = true;
      } else if (tapToFlipPref === 'false') {
        this.tapToFlip = false;
      } else {
        this.tapToFlip = this.flipMode === 'tap';
      }
      const trimPref = await getPref('localdm.trimMargins');
      if (trimPref === 'false') {
        this.trimMargins = false;
      } else if (trimPref === 'true') {
        this.trimMargins = true;
      }
      const turnPref = await getPref('localdm.turnMode');
      if (turnPref === 'book' || turnPref === 'swap') {
        this.turnMode = turnPref;
      }
      const motionPref = await getPref('localdm.motionEnabled');
      if (motionPref === 'false') {
        this.motionEnabled = false;
      } else if (motionPref === 'true') {
        this.motionEnabled = true;
      }
      setUserMotionEnabled(this.motionEnabled);
    } catch {
      // ignore
    }
  }

  static normalizeAddress(raw: string): string {
    const s = raw.trim().replace(/：/g, ':').replace(/。/g, '.');
    if (s.length === 0 || /\s/.test(s)) return '';
    const withScheme = s.includes('://') ? s : `http://${s}`;
    try {
      const url = new URL(withScheme);
      if (!url.hostname) return '';
      const host = url.hostname.includes(':') && !url.hostname.startsWith('[') ? `[${url.hostname}]` : url.hostname;
      const port = url.port ? url.port : '5188';
      return `${host}:${port}`;
    } catch {
      return '';
    }
  }

  private scheduleLiveRefresh(): void {
    if (this.pollingForTransport === this.transportToken) {
      this.liveRefreshPending = true;
    } else {
      void this.poll();
    }
  }

  // 一次 SSE 重连可能重放旧帧。只保留少量已结束的预览 ID，正式消息仍以序号合并。
  private readonly retiredStreams = new Set<string>();

  private retireStream(id: string): boolean {
    this.retiredStreams.add(id);
    if (this.retiredStreams.size > 256) this.retiredStreams.delete(this.retiredStreams.values().next().value!);
    if (this.streamingPublicMessage?.messageId !== id) return false;
    this.streamingPublicMessage = null;
    return true;
  }

  private settlePublicReplies(messages: readonly PublicMessage[]): boolean {
    let cleared = false;
    for (const message of messages) {
      if (message.kind === 'HostReply' && message.messageId) {
        cleared = this.retireStream(message.messageId) || cleared;
      }
    }
    return cleared;
  }

  private onLiveEvent = (event?: LiveEventPayload): void => {
    if (event?.data) {
      try {
        const decoded: unknown = JSON.parse(event.data);
        if (isRecord(decoded)) {
          const sessionMismatch =
            typeof decoded.sessionId === 'string' &&
            this._sessionId !== null &&
            decoded.sessionId !== this._sessionId;
          const generationMismatch =
            typeof decoded.generation === 'number' &&
            this._generation !== null &&
            decoded.generation !== this._generation;
          if (decoded.resyncRequired === true || sessionMismatch || generationMismatch) {
            this.talkReads.awaitSnapshot();
            this.scheduleLiveRefresh();
            return;
          }

          let handledInline = false;
          let needsFallbackPoll = false;
          let dirty = false;

          const eventType = event.type || '';
          const payloadType = typeof decoded.type === 'string' ? decoded.type : '';
          const isWhisperPayload =
            (eventType === 'whisper' || payloadType === 'whisper') &&
            (this.stage === 'inGame' || this.stage === 'downloading') &&
            Boolean(this.myRoleId);

          if (isWhisperPayload) {
            if (typeof decoded.roleId === 'string' && decoded.roleId !== this.myRoleId) {
              return;
            }
            const rawWhisperList = Array.isArray(decoded.messages)
              ? decoded.messages
              : decoded.message
                ? [decoded.message]
                : decoded.whisper
                  ? [decoded.whisper]
                  : [];
            const incomingWhispers = parsePrivateMessages(rawWhisperList);
            if (incomingWhispers.length > 0) {
              const existingSeqs = new Set(this.whisperMessages.map((m) => m.sequence));
              // 推送只带主持的回复；它前一个序号空着，就是待确认的那句自己的话，一起落进列表。
              const reply = incomingWhispers.find((m) => m.role === 'assistant');
              const pending = this.pendingWhisper;
              const confirmsPending = pending !== null && reply !== undefined && reply.sequence > 1 &&
                !existingSeqs.has(reply.sequence) && !existingSeqs.has(reply.sequence - 1);
              if (confirmsPending) {
                const blocks = this.buildAttachedCardBlocks(pending.text, pending.attachedCardIds);
                incomingWhispers.push({
                  sequence: reply.sequence - 1,
                  role: 'user',
                  text: pending.text,
                  createdAt: reply.createdAt,
                  ...(blocks ? { blocks } : {}),
                });
              }
              const merged = mergePrivateMessages(this.whisperMessages, incomingWhispers);
              if (!privateMessagesEqual(this.whisperMessages, merged)) {
                this.whisperMessages = merged;
                if (confirmsPending) {
                  this.recordConfirmedWhisperRequest(pending.requestId);
                  this.pendingWhisper = null;
                  this.streamingWhisper = null;
                }
                if (this.section !== 'whisper') {
                  for (const msg of incomingWhispers) {
                    if (!existingSeqs.has(msg.sequence) && msg.role === 'assistant') {
                      this.unreadWhisper += 1;
                    }
                  }
                }
                dirty = true;
              }
              handledInline = true;
            }
          }

          const isSharedBoardEventPayload =
            (this.stage === 'inGame' || this.stage === 'downloading') &&
            (eventType === 'shared_board_event' || payloadType === 'shared_board_event');

          if (isSharedBoardEventPayload) {
            const matchesScope =
              (typeof decoded.sessionId !== 'string' || this._sessionId === null || decoded.sessionId === this._sessionId) &&
              (typeof decoded.generation !== 'number' || this._generation === null || decoded.generation === this._generation);
            if (matchesScope) {
              const evt = parseWireSharedBoardEvent(decoded.event ?? decoded);
              if (evt) {
                this.sharedBoard.applyIncomingServerEvent(evt);
              }
            }
            handledInline = true;
          }

          const isSharedBoardPresencePayload =
            !isSharedBoardEventPayload &&
            (this.stage === 'inGame' || this.stage === 'downloading') &&
            (eventType === 'shared_board_presence' || payloadType === 'shared_board_presence');

          if (isSharedBoardPresencePayload) {
            const matchesScope =
              (typeof decoded.sessionId !== 'string' || this._sessionId === null || decoded.sessionId === this._sessionId) &&
              (typeof decoded.generation !== 'number' || this._generation === null || decoded.generation === this._generation);
            if (matchesScope && Array.isArray(decoded.viewers)) {
              const viewers: SharedBoardPresenceViewer[] = [];
              for (const raw of decoded.viewers) {
                if (isRecord(raw) && typeof raw.roleId === 'string' && raw.roleId.trim()) {
                  viewers.push({ roleId: raw.roleId.trim(), writing: raw.writing === true });
                }
              }
              this.sharedBoard.setViewers(viewers);
            }
            handledInline = true;
          }

          const isWhisperStreamPayload =
            !isWhisperPayload &&
            !isSharedBoardEventPayload &&
            !isSharedBoardPresencePayload &&
            (this.stage === 'inGame' || this.stage === 'downloading') &&
            Boolean(this.myRoleId) &&
            (eventType === 'whisper_stream' || payloadType === 'whisper_stream');

          if (isWhisperStreamPayload) {
            const matchesSession =
              (typeof decoded.sessionId !== 'string' || this._sessionId === null || decoded.sessionId === this._sessionId) &&
              (typeof decoded.generation !== 'number' || this._generation === null || decoded.generation === this._generation) &&
              (typeof decoded.roleId !== 'string' || decoded.roleId === this.myRoleId);
            const reqId = typeof decoded.requestId === 'string' ? decoded.requestId : '';
            if (matchesSession && reqId && this.pendingWhisper?.requestId === reqId) {
              if (decoded.done === true && (typeof decoded.text !== 'string' || decoded.text.trim().length === 0)) {
                if (this.streamingWhisper?.requestId === reqId) {
                  this.streamingWhisper = null;
                  dirty = true;
                }
              } else if (typeof decoded.text === 'string') {
                if (
                  this.streamingWhisper?.requestId !== reqId ||
                  this.streamingWhisper.text !== decoded.text
                ) {
                  this.streamingWhisper = { requestId: reqId, text: decoded.text };
                  dirty = true;
                }
              }
              handledInline = true;
            }
          }

          const isPublicStreamPayload =
            !isWhisperPayload &&
            (this.stage === 'inGame' || this.stage === 'downloading') &&
            (eventType === 'public_stream' || payloadType === 'public_stream');

          if (isPublicStreamPayload) {
            const id = decoded.messageId;
            if (typeof id === 'string' && id.length > 0) {
              if (decoded.done === true) {
                dirty = this.retireStream(id);
              } else if (typeof decoded.text === 'string' && decoded.text.trim() &&
                !this.retiredStreams.has(id) && !this.messages.some(m => m.messageId === id)) {
                this.previewInterrupted = false;
                const current = this.streamingPublicMessage;
                if (current && current.messageId !== id) this.retireStream(current.messageId);
                if (current?.messageId !== id || current.text !== decoded.text) {
                  this.streamingPublicMessage = { messageId: id, text: decoded.text };
                  dirty = true;
                }
              }
              handledInline = true;
            }
          }

          const hasPublicShape =
            !isWhisperPayload &&
            !isPublicStreamPayload &&
            (this.stage === 'inGame' || this.stage === 'downloading') &&
            (eventType === 'message' ||
              eventType === 'public' ||
              eventType === 'chat' ||
              payloadType === 'message' ||
              payloadType === 'public' ||
              payloadType === 'public_message' ||
              payloadType === 'chat' ||
              Array.isArray(decoded.messages) ||
              isRecord(decoded.message) ||
              isRecord(decoded.publicMessage) ||
              (typeof decoded.sequence === 'number' && typeof decoded.text === 'string'));

          if (hasPublicShape) {
            const rawMessages: Array<Record<string, unknown>> = [];
            if (Array.isArray(decoded.messages)) {
              for (const item of decoded.messages) {
                if (isRecord(item)) rawMessages.push(item);
              }
            } else if (isRecord(decoded.message)) {
              rawMessages.push(decoded.message);
            } else if (isRecord(decoded.publicMessage)) {
              rawMessages.push(decoded.publicMessage);
            } else if (typeof decoded.sequence === 'number' && typeof decoded.text === 'string') {
              rawMessages.push(decoded);
            }
            const incomingPublic = rawMessages
              .map((m) => parsePublicMessage(m))
              .filter((m) => m.sequence > 0)
              .sort((a, b) => a.sequence - b.sequence);
            if (incomingPublic.length > 0) {
              if (this.settlePublicReplies(incomingPublic)) dirty = true;
              const { merged, addedCount, changed } = mergePublicMessages(this.messages, incomingPublic);
              if (changed) {
                const prevMsgs = this.messages;
                this.messages = merged;
                if (this.section !== 'talk' && addedCount > 0) {
                  this.unreadTalk += addedCount;
                }
                if (addedCount > 0) {
                  this.notifyIncomingMentions(prevMsgs, incomingPublic);
                }
                dirty = true;
              }
              // A replay can start after a gap or contain duplicates around one.
              // Never let a push skip the missing prefix of the durable HTTP feed.
              for (const { sequence } of incomingPublic) {
                if (sequence <= this.nextSequence) continue;
                if (sequence !== this.nextSequence + 1) {
                  needsFallbackPoll = true;
                  break;
                }
                this.nextSequence = sequence;
              }
              if (typeof decoded.nextSequence === 'number' && decoded.nextSequence > this.nextSequence) {
                needsFallbackPoll = true;
              }
              handledInline = true;
            }
          }

          if (isRecord(decoded.host)) {
            if (typeof decoded.host.busy === 'boolean' && this.hostBusy !== decoded.host.busy) {
              this.hostBusy = decoded.host.busy;
              dirty = true;
            }
            if (typeof decoded.host.speaking === 'boolean' && this.hostSpeaking !== decoded.host.speaking) {
              this.hostSpeaking = decoded.host.speaking;
              dirty = true;
            }
            const nextPaused = decoded.host.paused === true;
            if (this.hostPaused !== nextPaused) {
              this.hostPaused = nextPaused;
              dirty = true;
            }
            if (typeof decoded.host.mentionOnly === 'boolean' && this.hostMentionOnly !== decoded.host.mentionOnly) {
              this.hostMentionOnly = decoded.host.mentionOnly;
              dirty = true;
            }
            handledInline = true;
          }

          if ((this.stage === 'inGame' || this.stage === 'downloading') && isRecord(decoded.ui)) {
            const nextUi = parseTableUi(decoded.ui);
            const uiMatchesSession =
              (!nextUi.sessionId || this._sessionId === null || nextUi.sessionId === this._sessionId) &&
              (this._generation === null || nextUi.contentGeneration === this._generation);
            if (uiMatchesSession) {
              if (!tableUiEquals(this.ui, nextUi)) {
                this.ui = nextUi;
                dirty = true;
              }
              handledInline = true;
            } else {
              needsFallbackPoll = true;
            }
          } else if (
            (this.stage === 'inGame' || this.stage === 'downloading') &&
            (eventType === 'phase' ||
              payloadType === 'phase' ||
              typeof decoded.phaseTitle === 'string' ||
              typeof decoded.phaseId === 'string')
          ) {
            const incomingSessionId = typeof decoded.sessionId === 'string' ? decoded.sessionId : '';
            const hasNumericGeneration = typeof decoded.contentGeneration === 'number';
            const sessionMatches =
              this._sessionId === null || (incomingSessionId.length > 0 && incomingSessionId === this._sessionId);
            const generationMatches =
              this._generation === null || (hasNumericGeneration && decoded.contentGeneration === this._generation);
            if (sessionMatches && generationMatches) {
              const incomingGeneration = hasNumericGeneration
                ? (decoded.contentGeneration as number)
                : this.ui.contentGeneration;
              const mergedUi = parseTableUi({
                ...this.ui,
                ...decoded,
                sessionId: incomingSessionId || this.ui.sessionId,
                contentGeneration: incomingGeneration,
              });
              if (!tableUiEquals(this.ui, mergedUi)) {
                this.ui = mergedUi;
                dirty = true;
              }
              const hasFullPhaseState =
                Array.isArray(decoded.controls) &&
                Array.isArray(decoded.phases) &&
                typeof decoded.revision === 'number';
              if (!hasFullPhaseState) {
                needsFallbackPoll = true;
              }
              if (this.ui.reviewUnlocked && !this.truthUnlocked && !this.bookReloadPending) {
                this.bookReloadPending = true;
                needsFallbackPoll = true;
                dirty = true;
              }
              handledInline = true;
            } else {
              needsFallbackPoll = true;
            }
          }

          if (dirty) {
            this.notify();
          }
          if (handledInline && !needsFallbackPoll) {
            return;
          }
        }
      } catch {
        // 忽略格式异常的 SSE 载荷，继续走轮询兜底。
      }
    }
    this.scheduleLiveRefresh();
  };

  private startPollingWithInterval(intervalMs: number): void {
    if (this.poller && this.pollIntervalMs === intervalMs) return;
    this.stopPolling();
    this.pollIntervalMs = intervalMs;
    this.poller = setInterval(() => {
      void this.poll();
    }, intervalMs);
  }

  private onSseConnected = (): void => {
    this.sseConnected = true;
    if (this.api) {
      this.startPollingWithInterval(AppState.pollHealthySseMs);
      this.scheduleLiveRefresh();
    }
  };

  private onSseDisconnected = (): void => {
    const prevConnected = this.sseConnected;
    const prevInterrupted = this.previewInterrupted;
    this.sseConnected = false;
    this.previewInterrupted = this.streamingPublicMessage !== null;
    if (this.api) {
      this.startPollingWithInterval(AppState.pollEveryMs);
    }
    if (prevConnected !== this.sseConnected || prevInterrupted !== this.previewInterrupted) {
      this.notify();
    }
  };

  private startPolling = (): void => {
    this.startPollingWithInterval(
      this.sseConnected ? AppState.pollHealthySseMs : AppState.pollEveryMs,
    );
  };

  private stopPolling = (): void => {
    if (this.poller) {
      clearInterval(this.poller);
      this.poller = null;
    }
  };

  discoveryStatus: 'idle' | 'probingSaved' | 'searching' | 'notFound' = 'idle';
  private activeAutoConnectAbort: AbortController | null = null;
  private pendingHostId: string | null = null;

  async autoConnect(discover: typeof findLocalDm = findLocalDm): Promise<void> {
    const initialToken = this.connectToken;
    this.activeAutoConnectAbort?.abort();
    const autoAbort = new AbortController();
    this.activeAutoConnectAbort = autoAbort;
    const probeFetch: ProbeFetch | undefined = this.fetchFactory
      ? (this.fetchFactory() as unknown as ProbeFetch)
      : undefined;

    let silProxyHost: string | null = null;
    let queryServer: string | null = null;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search);
        const rawServer = params.get('server');
        if (rawServer) {
          const normalized = AppState.normalizeAddress(rawServer);
          if (normalized) queryServer = normalized;
        }
        const host = window.location.hostname?.toLowerCase();
        if ((host === '127.0.0.1' || host === 'localhost' || host === '[::1]') && typeof fetch === 'function') {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 800);
          try {
            const resp = await fetch(`${window.location.origin}/__dm_sil_config.json`, { signal: ctrl.signal });
            if (resp.ok) {
              const cfg = (await resp.json()) as { devProxy?: unknown };
              if (cfg?.devProxy === true && window.location.host) {
                TabletApi.enableWebDevProxyOrigin(window.location.origin);
                silProxyHost = window.location.host;
              }
            }
          } catch {
            // 非代理模式（如纯 Expo Metro 或 Jest）忽略即可
          } finally {
            clearTimeout(timer);
          }
        }
      } catch {
        // ignore URL/probe errors
      }
      if (initialToken !== this.connectToken || autoAbort.signal.aborted) return;
    }

    if (silProxyHost) {
      await this.connect(silProxyHost);
      return;
    }
    if (queryServer) {
      const info = await probeIdentify(queryServer, probeFetch, 3000, autoAbort.signal);
      if (initialToken !== this.connectToken || autoAbort.signal.aborted) return;
      if (info) {
        await this.connect(queryServer, info.hostId);
        return;
      }
    }

    const [savedAddress, savedHostId] = await Promise.all([
      TabletApi.savedAddress(),
      TabletApi.savedHostId(),
    ]);
    if (initialToken !== this.connectToken || autoAbort.signal.aborted) return;

    const scanToken = this.connectToken;
    let winner: { address: string; hostId?: string | null } | null = null;
    let discoverDone = false;

    this.discoveryStatus = savedAddress ? 'probingSaved' : 'searching';
    this.notify();

    const probeSavedPromise = (async () => {
      if (!savedAddress) return;
      const info = await probeIdentify(savedAddress, probeFetch, 3000, autoAbort.signal);
      if (scanToken !== this.connectToken || autoAbort.signal.aborted || winner) return;
      const hostMatches = !savedHostId || info?.hostId === savedHostId;
      if (info && hostMatches) {
        winner = { address: savedAddress, hostId: info.hostId };
        autoAbort.abort();
        return;
      }
      // 旧地址超时、不可达或 hostId 不匹配：标记旧地址过期，保留 hostId 以便发现时优先认出同一台电脑。
      await TabletApi.clearAddress();
      if (scanToken === this.connectToken && !winner && !discoverDone && this.discoveryStatus === 'probingSaved') {
        this.discoveryStatus = 'searching';
        this.notify();
      }
    })();

    const discoverPromise = (async () => {
      let address: string | null = null;
      try {
        address = await discover(
          () => scanToken !== this.connectToken || autoAbort.signal.aborted || winner !== null,
          undefined,
          undefined,
          undefined,
          savedHostId,
        );
      } catch { /* QR fallback */ }
      discoverDone = true;
      if (address && scanToken === this.connectToken && !autoAbort.signal.aborted && !winner) {
        if (savedHostId) {
          const info = await probeIdentify(address, probeFetch, 3000, autoAbort.signal);
          if (scanToken !== this.connectToken || autoAbort.signal.aborted || winner) return;
          if (!info || info.hostId !== savedHostId) return;
          winner = { address, hostId: info.hostId };
        } else {
          winner = { address };
        }
        autoAbort.abort();
      }
    })();

    // 并行等待：任一方先命中即立刻 abort 另一方并进入连接；只有双方都结束且无命中才报 notFound。
    await Promise.race([
      Promise.all([probeSavedPromise, discoverPromise]),
      new Promise<void>(resolve => {
        const check = () => {
          if (winner || autoAbort.signal.aborted) resolve();
        };
        autoAbort.signal.addEventListener('abort', check, { once: true });
      }),
    ]);

    if (this.activeAutoConnectAbort === autoAbort) {
      this.activeAutoConnectAbort = null;
    }
    if (scanToken !== this.connectToken) return;
    const picked = winner as { address: string; hostId?: string | null } | null;
    if (picked) {
      await this.connect(picked.address, picked.hostId);
      return;
    }
    this.discoveryStatus = 'notFound';
    this.notify();
  }

  async connect(address: string, knownHostId?: string | null): Promise<void> {
    const trimmed = AppState.normalizeAddress(address);
    if (!trimmed) return;
    this.activeAutoConnectAbort?.abort();
    this.activeAutoConnectAbort = null;
    this.pendingHostId = knownHostId ?? null;
    const token = ++this.connectToken;
    ++this.transportToken;
    this.discoveryStatus = 'idle';
    this._readerAuthorizationPending = false;
    this.openedKey = null;
    this.lastStoryKey = null;
    this.resetReaderAuthorization(false);
    this.catalogConfirmedSinceConnect = false;
    this.liveEvents?.close();
    this.liveEvents = null;
    this.liveRefreshPending = false;
    this.sseConnected = false;
    this.stopPolling();
    this.talkReads.awaitSnapshot();
    this.talkReads = new TalkReadScope();
    this.api?.close();
    this.api = null;

    this.closeReaderModes();
    this.serverAddress = trimmed;
    this.showDemoMode = false;
    this.catalog = emptyCatalog();
    this.book = emptyRoleBook();
    this.rolePageCount = 0;
    this.handbookPageCount = 0;
    this.truthPageCount = 0;
    this.truthUnlocked = false;
    this.viewingTruthInHandbook = false;
    this.truthPage = 1;
    this.isAdmin = false;
    this.page = 1;
    this.handbookPage = 1;
    this.openedPages = 0;
    this.myRoleId = null;
    this.bookReloadPending = false;
    this.ui = waitingTableUi();
    this.messages = [];
    this.streamingPublicMessage = null;
    this.retiredStreams.clear();
    this.whisperMessages = [];
    this.pendingWhisper = null;
    this.streamingWhisper = null;
    this.hostBusy = false;
    this.hostSpeaking = false;
    this.hostPaused = false;
    this.hostAsking = [];
    this.resetCardViews();
    this.nextSequence = 0;
    this._sessionId = null;
    this._generation = null;
    this._connectionHealth = 'offline';
    this.linkFailure = null;
    this.debugLastPollError = null;
    this.consecutiveControlFailures = 0;
    this.disconnectCount = 0;
    this.reconnectAttempt = 0;
    this.clearRetryTimer();
    this.notify();

    const deviceId = await TabletApi.deviceId();
    if (token !== this.connectToken) return;
    const deviceSecret = await TabletApi.deviceSecret();
    if (token !== this.connectToken) return;

    const api = new TabletApi(
      `http://${trimmed}/`,
      deviceId,
      this.fetchFactory?.() ?? null,
      deviceSecret,
    );
    this.avatarLegacyUnsupported = false;
    this.lastAvatarHealAttemptAt = 0;
    this.whisperBackoffMs = 0;
    this.whisperNextRetryAt = 0;
    this.whisperCursorResetPending = false;
    // Older desktop servers may not expose join; catalog remains the compatibility path.
    const joinRes = await api.post('/tablet/join', undefined, 3000).catch(() => null);
    if (token !== this.connectToken) return;
    let handshakeConfirmed = joinRes !== null && joinRes.status >= 200 && joinRes.status < 300;
    if (!handshakeConfirmed) {
      try {
        const probe = await api.jsonConditional<Record<string, unknown>>('/tablet/catalog');
        if (token !== this.connectToken) return;
        if (probe.status === 'ok' || probe.status === 'notModified') {
          handshakeConfirmed = true;
          api.clearEtags();
        } else {
          this.recordControlFailure(new TabletApiError('notLocalDm', 'catalog'), api);
        }
      } catch (probeError) {
        if (token !== this.connectToken) return;
        this.recordControlFailure(probeError, api);
      }
    }
    this.api = api;
    if (!handshakeConfirmed) {
      // 电脑没开但本机有上次下载好的本：先打开看，后台继续重连。没有就是地址不对，留在连接页改。
      if (this.linkFailure !== 'notLocalDm') await this.restoreReaderSnapshot(api, token);
      if (token !== this.connectToken) return;
      if (!this.readerSnapshotRestored) {
        this.api?.close();
        this.api = null;
        this.recomputeStage();
        this.notify();
        return;
      }
    }
    this.recomputeStage();
    await this.poll();
    if (token !== this.connectToken) return;
    if (!this.online && !this.readerSnapshotRestored && !this.catalogConfirmedSinceConnect && this.linkFailure !== 'notLocalDm') {
      const snapshotApi = this.api;
      if (snapshotApi) {
        await this.restoreReaderSnapshot(snapshotApi, token);
      }
    }
    if (token !== this.connectToken) return;
    const activeApi = this.api;
    if (!activeApi) return;
    this.stopPolling();
    this.startPolling();
    const live = new LiveEvents(
      activeApi.base,
      activeApi.device,
      this.onSseConnected,
      this.onSseDisconnected,
      this.onLiveEvent,
      activeApi.secret,
      this.liveConnector,
      { rng: this.rng },
    );
    this.liveEvents = live;
    live.start();
  }

  /** 正在问「离开这台主持电脑？」，由最外层统一弹出 */
  leaveAsked = false;
  askLeave(asked = true): void {
    this.leaveAsked = asked;
    this.notify();
  }

  async disconnect(preserveAddress = false): Promise<void> {
    this.leaveAsked = false;
    void friction.snapshot();
    this.closeReaderModes();
    this.clearWaitingSeats();
    this.activeAutoConnectAbort?.abort();
    this.activeAutoConnectAbort = null;
    this.pendingHostId = null;
    this.liveEvents?.close();
    this.liveEvents = null;
    this.sseConnected = false;
    this.clearRetryTimer();
    sharedImageLoadScheduler.cancelAll();
    this._readerAuthorizationPending = false;
    this.resetReaderAuthorization(!preserveAddress);
    ++this.connectToken;
    ++this.transportToken;
    this.discoveryStatus = 'idle';
    this.stopPolling();
    this.talkReads.awaitSnapshot();
    this.talkReads = new TalkReadScope();
    this.api?.close();
    this.api = null;
    if (!preserveAddress) await TabletApi.clearAddress();
    this.myRoleId = null;
    void this.readerNotes.bind(null, null);
    this.unbindBoardScopes();
    this.catalog = emptyCatalog();
    this.book = emptyRoleBook();
    this.rolePageCount = 0;
    this.handbookPageCount = 0;
    this.truthPageCount = 0;
    this.truthUnlocked = false;
    this.viewingTruthInHandbook = false;
    this.truthPage = 1;
    this.isAdmin = false;
    this.openedPages = 0;
    this.page = 1;
    this.handbookPage = 1;
    this.resetCardViews();
    this.pendingComposerPrefill = null;
    this.pendingFocusMessage = null;
    this.bookReloadPending = false;
    this._connectionHealth = 'online';
    this.linkFailure = null;
    this.debugLastPollError = null;
    this.consecutiveControlFailures = 0;
    this.disconnectCount = 0;
    this.reconnectAttempt = 0;
    this.openedKey = null;
    this.lastStoryKey = null;
    this.recomputeStage();
    this.notify();
  }

  refreshNow(): Promise<void> {
    return this.poll();
  }

  dispose(): void {
    this.clearWaitingSeats();
    this.activeAutoConnectAbort?.abort();
    this.activeAutoConnectAbort = null;
    this.liveEvents?.close();
    this.liveEvents = null;
    this.sseConnected = false;
    this.clearRetryTimer();
    sharedImageLoadScheduler.cancelAll();
    this.readerCache?.cancel();
    this.resetReaderAuthorization(false);
    ++this.connectToken;
    ++this.transportToken;
    this.stopPolling();
    this.talkReads.awaitSnapshot();
    this.talkReads = new TalkReadScope();
    this.api?.close();
    this.api = null;
    void friction.snapshot();
    this.readerNotes.dispose();
    this.unbindBoardScopes();
    this.listeners.clear();
  }

  async poll(): Promise<void> {
    const api = this.api;
    const previousProgress = this.readingProgress;
    const token = this.connectToken;
    const transport = this.transportToken;
    if (!api || this.pollingForTransport === transport) return;
    this.clearRetryTimer();
    this.pollingForTransport = transport;
    let readTicket = this.talkReads.snapshotTicket;
    const identity = captureTaskIdentity(this)!;
    let catalogApplied = false;
    try {
      const catRes = await api.jsonConditional<Record<string, unknown>>('/tablet/catalog');
      if (!isTaskIdentityCurrent(this, identity)) return;
      if (catRes.status === 'error') throw new TabletApiError('notLocalDm', 'catalog');
      const catNotModified = catRes.status === 'notModified' && this.confirmedReaderCatalog !== null;
      const catJson = catNotModified ? this.confirmedReaderCatalog : (catRes.status === 'ok' ? catRes.data : null);
      if (!catJson) throw new TabletApiError('notLocalDm', 'catalog');
      if (!catNotModified && catJson.resyncRequired === true) {
        this.handleTransientResync(api, catJson.transitioning === true);
        return;
      }
      const incoming = catNotModified ? this.catalog : parseCatalog(catJson);
      const catChanged = catNotModified ? false : !catalogEquals(this.catalog, incoming);
      // 首次获悉远端换局或同席重新认领时就撤旧读，不等清缓存、读本或 React 卸载。
      if (catChanged && (this.stage === 'inGame' || this.stage === 'downloading') && (
        incoming.sessionId !== this.catalog.sessionId || incoming.generation !== this.catalog.generation ||
        incoming.storyState !== 'Ready' || incoming.mine !== this.catalog.mine ||
        incoming.taskIdentity?.instanceId !== this.catalog.taskIdentity?.instanceId ||
        incoming.taskIdentity?.claimEpoch !== this.catalog.taskIdentity?.claimEpoch ||
        incoming.taskIdentity?.transitionEpoch !== this.catalog.taskIdentity?.transitionEpoch
      ) && readTicket === this.talkReads.snapshotTicket) {
        this.talkReads.awaitSnapshot();
        readTicket = this.talkReads.snapshotTicket;
      }
      // 等旧本文件和 PDF 清完再允许本轮加载。跨地址、跨重启按持久化标识判断。
      const transition = this.readerTransition.then(async () => {
        if (isTaskIdentityCurrent(this, identity)) await this.syncReaderOwner(catJson);
      });
      this.readerTransition = transition.catch(() => {});
      await transition;
      if (!isTaskIdentityCurrent(this, identity)) return;
      const takenOverRole = incoming.devices?.find(d => d.isSelf)?.takenOverRoleId;
      const previousTakeover = this.catalog.devices?.find(d => d.isSelf)?.takenOverRoleId;
      // Never use another device's continued occupancy as proof that we still own its role.
      const incomingRole = incoming.mine || (!takenOverRole && incoming.mine === null &&
        this.myRoleId && incoming.claimedRoles.has(this.myRoleId) ? this.myRoleId : null);
      // Absence of the flag means an older host: retain its original direct-entry path.
      const seatKey = incoming.storyState === 'Ready' && incomingRole && incoming.sessionStarted === false
        ? this.seatKey(incoming, incomingRole) : null;
      const wait = seatKey && this.passedSeatKey !== seatKey &&
        (await getPref('localdm.admittedSeat')) !== seatKey && this.passedSeatKey !== seatKey;
      if (!isTaskIdentityCurrent(this, identity)) return;
      const needsTable = !wait && incoming.storyState === 'Ready' && incomingRole !== null;
      // 先收齐同一轮目录、消息和 UI，再修改本地目录或消息游标。
      // 已换局时从零拉消息，不能把上一局游标传给新局。
      const after = incoming.sessionId === identity.sessionId && incoming.generation === identity.generation
        ? this.nextSequence : 0;
      const tableBatch = needsTable ? await Promise.all([
        api.jsonConditional<Record<string, unknown>>(`/tablet/public?after=${after}`),
        api.jsonConditional<Record<string, unknown>>('/tablet/ui?includeMessages=0'),
      ]) : null;
      if (!isTaskIdentityCurrent(this, identity)) return;
      let pubPayload: Record<string, unknown> | 'notModified' | null = null;
      let tablePayload: Record<string, unknown> | 'notModified' | null = null;
      if (tableBatch) {
        const [pubRes, tableRes] = tableBatch;
        const matches = (data: Record<string, unknown>, generationKey: string) =>
          data.resyncRequired !== true && data.sessionId === incoming.sessionId &&
          data[generationKey] === incoming.generation;
        if (pubRes.status === 'error') {
          this.handleTransientResync(api, false);
          return;
        }
        if (pubRes.status === 'ok' && !matches(pubRes.data, 'generation')) {
          this.handleTransientResync(api, pubRes.data.transitioning === true);
          return;
        }
        if (tableRes.status === 'ok' && !matches(tableRes.data, 'contentGeneration')) {
          this.handleTransientResync(api, tableRes.data.transitioning === true);
          return;
        }
        pubPayload = pubRes.status === 'notModified' ? 'notModified' : pubRes.data;
        tablePayload =
          tableRes.status === 'notModified'
            ? 'notModified'
            : tableRes.status === 'ok'
              ? tableRes.data
              : null;
      }
      this.catalogConfirmedSinceConnect = true;

      const wasOffline = !this.online;
      // 仅当离线恢复后发现剧本/对局/代数/角色已变化时，才清空内存校验状态并重验；
      // 同一局同一角色的短暂断线抖动或同局冷启快照重连，直接复用已校验的本地文件，后台静默核验不闪白屏。
      const sameLiveGame =
        (this.stage === 'inGame' || this.stage === 'downloading') &&
        incoming.storyState === 'Ready' &&
        incoming.storyTitle === this.catalog.storyTitle &&
        incoming.generation === this._generation &&
        (incoming.sessionId || null) === this._sessionId &&
        incomingRole === this.myRoleId;
      if (wasOffline && this.readerCacheIdentity !== null && !sameLiveGame) {
        this._readerAuthorizationPending = true;
        ++this.readerCacheEpoch;
        this.readerCache.invalidate();
        this.checkingReaderCache = true;
        this.notify();
        try {
          await this.readerCache.forgetSnapshot(api.base, api.device);
        } finally {
          if (token === this.connectToken && transport === this.transportToken && api === this.api) {
            this.checkingReaderCache = false;
          }
        }
        if (!isTaskIdentityCurrent(this, identity)) return;
      }

      const prevStage = this.stage;
      const prevMyRoleId = this.myRoleId;
      const prevIsAdmin = this.isAdmin;
      const prevOnline = this.online;
      const prevHealth = this._connectionHealth;
      const prevLinkFailure = this.linkFailure;
      const prevReconnectAttempt = this.reconnectAttempt;
      const prevHasNewCards = this.hasNewCards;
      const prevBookReloadPending = this.bookReloadPending;
      const prevUnreadTalk = this.unreadTalk;

      const previousTitle = this.catalog.storyTitle;
      const previousGen = this._generation;
      const prevAvailableCardIds = catChanged
        ? new Set(this.catalog.cards.filter((c) => c.isAvailable).map((c) => c.cardId))
        : null;

      let dirty = false;
      catalogApplied = true;
      if (catChanged) {
        this.catalog = incoming;
        this.confirmedReaderCatalog = catJson;
        dirty = true;
      } else if (!catNotModified) {
        this.confirmedReaderCatalog = catJson;
      }
      if (this._generation !== this.catalog.generation) {
        this._generation = this.catalog.generation;
        dirty = true;
      }

      // 新到线索卡提醒
      if (prevAvailableCardIds) {
        const newCardAppeared = this.catalog.cards.some(
          (c) => c.isAvailable && !prevAvailableCardIds.has(c.cardId),
        );
        if (newCardAppeared && (this.stage === 'inGame' || this.stage === 'downloading') && this.section !== 'cards') {
          this.hasNewCards = true;
        }
      }

      const genChanged = previousGen !== null && previousGen !== this.catalog.generation;
      if (genChanged) {
        api.clearEtags();
        this.resetReaderAuthorization(true);
        this.confirmedReaderCatalog = catJson;
        this.messages = [];
        this.streamingPublicMessage = null;
        this.retiredStreams.clear();
        this.whisperMessages = [];
        this.pendingWhisper = null;
        this.streamingWhisper = null;
        this.pendingComposerPrefill = null;
        this.pendingFocusMessage = null;
        this.ui = waitingTableUi();
        this.hostBusy = false;
        this.hostSpeaking = false;
        this.hostPaused = false;
        this.hostAsking = [];
        this.resetCardViews();
        this.nextSequence = 0;
        this.unreadTalk = 0;
        this.hasNewCards = false;
        if (this.catalog.sessionId != null) {
          this._sessionId = this.catalog.sessionId.length === 0 ? null : this.catalog.sessionId;
        }
        this.resetScratchpad();
        dirty = true;
      } else if (this.syncSessionId(this.catalog.sessionId)) {
        api.clearEtags();
        this.ui = waitingTableUi();
        this.hostBusy = false;
        this.hostSpeaking = false;
        this.hostPaused = false;
        this.hostAsking = [];
        dirty = true;
      }

      if (!this.showDemoMode) friction.bind(this._sessionId, this.catalog.generation);
      if (!catNotModified && this.mergeCardViews(this.catalog.cardViews, this.catalog.hasCardViews)) {
        dirty = true;
      }

      this.isAdmin = this.catalog.isAdmin;

      const currentStoryKey = this.catalog.storyState === 'Ready'
        ? publicCacheKey(this.catalog)
        : null;
      const storySwitched =
        this.lastStoryKey !== null &&
        currentStoryKey !== null &&
        currentStoryKey !== this.lastStoryKey;
      this.lastStoryKey = currentStoryKey;

      let holdForClaim = false;
      if (this.catalog.storyState === 'None' || this.catalog.storyState === 'Preparing') {
        this.openedKey = null;
        this.invalidateBothCacheLayers();
        this.leaveRole();
      } else if (storySwitched) {
        // 规格第 4 节 15 行：换本（包标识或代次变化）作废两层缓存，清空角色，回到 opened 并预取新公开层。
        this.openedKey = null;
        this.invalidateBothCacheLayers();
        this.leaveRole();
      } else if (incoming.sessionStarted !== undefined && this.claiming && this.stage === 'pickRole') {
        // The outstanding POST owns its success/error feedback. Never promote a stale poll.
        // 认领时可能已读到新席的题目环节，但这里不能把它挂到旧席。
        // 未应用的响应也不能留下 ETag，否则新席只会拿到 304，永久缺失该环节。
        holdForClaim = true;
        if (tableBatch) api.clearEtags();
      } else if (wait && seatKey && incomingRole) {
        this.waitForSeats(incomingRole, seatKey);
      } else if (!incomingRole && takenOverRole && (this.myRoleId || previousTakeover !== takenOverRole)) {
        const role = incoming.roles.find(r => r.roleId === takenOverRole);
        this.clearSeatState();
        this.setReleasedNotice((role ? '「' + role.displayName + '」' : '原座位') + '已被其他平板接管，请重新选角。', takenOverRole);
      } else if ((this.waitingForSeats || this.stage === 'inGame' || this.stage === 'downloading') && !incomingRole && this.myRoleId) {
        const role = this.myRoleId;
        const index = this.catalog.roles.findIndex(r => r.roleId === role);
        this.clearSeatState();
        if (index >= 0) this.setReleasedNotice('已退回选角界面 · ' + (index + 1) + (incoming.claimedRoles.has(role)
          ? ' 号座已被认领' : ' 号座现可重新认领'), role);
      } else if (incomingRole && (
        !this.myRoleId ||
        this.waitingForSeats ||
        previousTitle !== this.catalog.storyTitle ||
        (!!incoming.mine && incoming.mine !== this.myRoleId) ||
        genChanged ||
        this.bookReloadPending ||
        this.readerSnapshotRestored ||
        (!sameLiveGame && wasOffline && this.confirmedReaderBook !== null)
      )) {
        this.bookReloadPending = true;
        const loaded = await this.loadBook(api);
        if (token !== this.connectToken || transport !== this.transportToken || api !== this.api) return;
        this.bookReloadPending = false;
        if (loaded) {
          this.clearWaitingSeats();
          this.recomputeStage();
        } else {
          this.leaveRole();
        }
        dirty = true;
      } else if (
        this.myRoleId &&
        !this.claiming &&
        this.catalog.mine !== this.myRoleId
      ) {
        this.leaveRole();
      }

      if (token !== this.connectToken || transport !== this.transportToken || api !== this.api) return;
      if (!holdForClaim) this.recomputeStage();
      const inSession = this.stage === 'inGame' || this.stage === 'downloading';

      if (inSession) {
        if (!tableBatch || this.myRoleId !== incomingRole ||
            this._sessionId !== (incoming.sessionId || null) ||
            this._generation !== incoming.generation) {
          this.handleTransientResync(api, false);
          return;
        }
        // 管理员在局中放行下一阅读阶段后，服务端通过 /tablet/catalog 透出最新 readingStages，
        // 即使处于同局同角色（sameLiveGame === true）也必须实时同步解锁并刷新界面。
        if (incoming.readingStages && !readingStagePlansEqual(this.readingStages, incoming.readingStages)) {
          this.readingStages = incoming.readingStages;
          dirty = true;
        }
        if (this.applyTable(pubPayload, tablePayload)) {
          dirty = true;
        }
        if (this.talkReads.acceptSnapshot(readTicket)) dirty = true;
        void this.refreshWhispers(api);
        await this.flushQueuedCardViews(api);
      } else if (this.talkReads.acceptSnapshot(readTicket)) {
        dirty = true;
      }
      if (token !== this.connectToken || transport !== this.transportToken || api !== this.api) return;

      this.linkFailure = null;
      this.reconnectAttempt = 0;
      this.consecutiveControlFailures = 0;
      this.consecutiveResyncCount = 0;
      if (this.pendingToast === AppState.RESYNC_TOAST_MESSAGE) {
        this.pendingToast = null;
      }
      this.debugLastPollError = null;
      this.clearRetryTimer();
      if (this._connectionHealth !== 'online') {
        const recoveredFromOffline = this._connectionHealth === 'offline';
        this._connectionHealth = 'online';
        if (recoveredFromOffline) {
          void TabletApi.saveAddress(this.serverAddress);
          if (this.pendingHostId) {
            void TabletApi.saveHostId(this.pendingHostId);
          } else {
            void api.json<{ hostId?: unknown }>('/tablet/identify')
              .then((res) => {
                if (typeof res?.hostId === 'string' && res.hostId.trim()) {
                  void TabletApi.saveHostId(res.hostId.trim());
                }
              })
              .catch(() => {});
          }
        }
      }
      if (inSession) {
        if (previousProgress && previousProgress === this.readingProgress) {
          void this.flushReadingProgress(previousProgress);
        }
        const previousCacheEpoch = this.readerCacheEpoch;
        await this.syncReaderCache(api, !sameLiveGame && (wasOffline || this.readerSnapshotRestored));
        this.readerCacheSyncedRole = this.myRoleId;
        if (previousCacheEpoch !== this.readerCacheEpoch) dirty = true;
        this.recomputeStage();
      }
      if (token !== this.connectToken || transport !== this.transportToken || api !== this.api) return;
      this.readerSnapshotRestored = false;
      this._readerAuthorizationPending = false;
      if (wasOffline && !this.readerCache.complete) {
        // 断线时可能取消了在途下载，重连恢复后重新允许自动续传未下完的资源。
        this.autoDownloadEpoch = -1;
      }
      if (inSession && this.myRoleId && this.catalog.storyState === 'Ready') {
        this.roleLayerKey = roleCacheKey(this.catalog, this.myRoleId);
      }
      if ((this.stage === 'opened' || this.stage === 'pickRole') && this.catalog.storyState === 'Ready') {
        void this.prefetchPublicLayer(api);
      }
      if (inSession && !this.downloadDisabled && this.readerCacheAvailable && !this.readerCache.complete &&
          !this.readerCache.busy &&
          (this.autoDownloadEpoch !== this.readerCacheEpoch || Date.now() - this.lastAutoDownloadAttemptAt >= 15000)) {
        this.autoDownloadEpoch = this.readerCacheEpoch;
        this.lastAutoDownloadAttemptAt = Date.now();
        void this.prepareReaderCache();
      }
      if (
        prevStage !== this.stage ||
        prevMyRoleId !== this.myRoleId ||
        prevIsAdmin !== this.isAdmin ||
        prevOnline !== this.online ||
        prevHealth !== this._connectionHealth ||
        prevLinkFailure !== this.linkFailure ||
        prevReconnectAttempt !== this.reconnectAttempt ||
        prevHasNewCards !== this.hasNewCards ||
        prevBookReloadPending !== this.bookReloadPending ||
        prevUnreadTalk !== this.unreadTalk
      ) {
        dirty = true;
      }
      if (dirty) {
        this.notify();
      }
      this.maybeHealMyAvatar();
      void this.inspectionQueue()?.flush();
    } catch (error) {
      if (token !== this.connectToken || transport !== this.transportToken || api !== this.api) return;
      this.recordControlFailure(error, api);
    } finally {
      if (this.pollingForTransport === transport) {
        this.pollingForTransport = null;
      }
      // 这一轮作废但 ETag 已经前进：不清掉的话主机以后只回 304，本地会一直拿认领前的旧目录当最新。
      if (!catalogApplied && api === this.api) api.clearEtags();
      if (this.liveRefreshPending && token === this.connectToken && transport === this.transportToken) {
        this.liveRefreshPending = false;
        void this.poll();
      }
    }
  }

  private async refreshWhispers(api: TabletApi): Promise<void> {
    const signal = this.talkReadSignal;
    if (this.whisperRefreshPending || signal.aborted) return;
    const now = Date.now();
    if (this.whisperNextRetryAt > now) return;
    const identity = captureTaskIdentity(this);
    if (!identity || identity.api !== api) return;
    this.whisperRefreshPending = true;
    try {
      const afterSeq = this.whisperCursorResetPending
        ? 0
        : this.whisperMessages.reduce((max, m) => Math.max(max, m.sequence), 0);
      const whisperRes = await api.jsonConditional<Record<string, unknown>>(
        `/tablet/whisper?afterSeq=${afterSeq}`,
        signal,
      );
      if (signal.aborted) return;
      if (whisperRes.status === 'notModified') {
        this.whisperBackoffMs = 0;
        this.whisperNextRetryAt = 0;
        if (
          this.pendingWhisper &&
          (isPendingWhisperConfirmed(this.whisperMessages, this.pendingWhisper) ||
            Date.now() - this.pendingWhisper.createdAt.getTime() >= 15000)
        ) {
          this.recordConfirmedWhisperRequest(this.pendingWhisper.requestId);
          this.pendingWhisper = null;
          this.streamingWhisper = null;
          this.notify();
        }
        return;
      }
      if (whisperRes.status === 'error') {
        const nextBackoffMs = Math.min(30000, this.whisperBackoffMs > 0 ? this.whisperBackoffMs * 2 : 2000);
        this.whisperBackoffMs = nextBackoffMs;
        this.whisperNextRetryAt = Date.now() + nextBackoffMs;
        if (whisperRes.httpStatus === 409) {
          this.whisperCursorResetPending = true;
          api.clearEtags();
          if (this.pendingWhisper) {
            this.pendingWhisper = null;
            this.streamingWhisper = null;
            this.notify();
          }
          this.requestTableResync(true);
        }
        return;
      }
      this.whisperBackoffMs = 0;
      this.whisperNextRetryAt = 0;
      this.whisperCursorResetPending = false;
      const whisper = whisperRes.data;
      if (!whisper || !Array.isArray(whisper.messages) || !isTaskIdentityCurrent(this, identity) ||
          whisper.sessionId !== identity.sessionId || whisper.generation !== identity.generation ||
          whisper.roleId !== identity.roleId) return;
      const incoming = parsePrivateMessages(whisper.messages);
      const merged = afterSeq === 0
        ? incoming
        : mergePrivateMessages(this.whisperMessages, incoming);
      const messagesChanged = !privateMessagesEqual(this.whisperMessages, merged);
      let pendingCleared = false;
      if (
        this.pendingWhisper &&
        (isPendingWhisperConfirmed(merged, this.pendingWhisper) ||
          Date.now() - this.pendingWhisper.createdAt.getTime() >= 15000)
      ) {
        this.recordConfirmedWhisperRequest(this.pendingWhisper.requestId);
        this.pendingWhisper = null;
        this.streamingWhisper = null;
        pendingCleared = true;
      }
      if (messagesChanged) {
        this.whisperMessages = merged;
      }
      if (messagesChanged || pendingCleared) {
        this.notify();
      }
    } catch {
      // 私聊历史独立刷新；失败时按指数退避延后重试，不阻塞公屏与状态轮询。
      const nextBackoffMs = Math.min(30000, this.whisperBackoffMs > 0 ? this.whisperBackoffMs * 2 : 2000);
      this.whisperBackoffMs = nextBackoffMs;
      this.whisperNextRetryAt = Date.now() + nextBackoffMs;
      if (this.pendingWhisper && Date.now() - this.pendingWhisper.createdAt.getTime() >= 15000) {
        this.pendingWhisper = null;
        this.streamingWhisper = null;
        this.notify();
      }
    } finally {
      this.whisperRefreshPending = false;
    }
  }

  private syncSessionId(incoming: string | null): boolean {
    if (incoming == null) return false;
    if (incoming.length === 0) {
      if (this._sessionId !== null) {
        const endingSessionId = this._sessionId;
        void this.readerNotes.bind(null, null);
        this.unbindBoardScopes();
        this.resetReaderAuthorization(true);
        this.resetCardViews();
        this.clearPersistedCardFlips(endingSessionId);
        this._sessionId = null;
        this.messages = [];
        this.streamingPublicMessage = null;
        this.retiredStreams.clear();
        this.whisperMessages = [];
        this.pendingWhisper = null;
        this.streamingWhisper = null;
        this.pendingComposerPrefill = null;
        this.pendingFocusMessage = null;
        this.unreadTalk = 0;
        this.unreadWhisper = 0;
        this.nextSequence = 0;
        return true;
      }
      return false;
    }
    if (this._sessionId === incoming) return false;
    const previousSessionId = this._sessionId;
    void this.readerNotes.bind(null, null);
    this.unbindBoardScopes();
    const switchedFromKnown = previousSessionId !== null;
    if (switchedFromKnown) {
      this.pendingComposerPrefill = null;
      this.pendingFocusMessage = null;
      this.resetReaderAuthorization(true);
      this.resetCardViews();
      this.clearPersistedCardFlips(previousSessionId);
    }
    const resetMessages = switchedFromKnown || this.nextSequence !== 0;
    this._sessionId = incoming;
    void this.loadCardFlipsForSession(incoming);
    if (switchedFromKnown) {
      this.resetScratchpad();
    }
    if (resetMessages) {
      this.messages = [];
      this.streamingPublicMessage = null;
      this.retiredStreams.clear();
      this.whisperMessages = [];
      this.pendingWhisper = null;
      this.streamingWhisper = null;
      this.pendingComposerPrefill = null;
      this.pendingFocusMessage = null;
      this.unreadTalk = 0;
      this.unreadWhisper = 0;
      this.nextSequence = 0;
      return true;
    }
    return false;
  }

  private requestTableResync(silent = false): void {
    // 丢弃整轮，不采用任何一个不一致的响应。下次正常轮询重新请求目录、角色本及全部消息。
    this.api?.clearEtags();
    this.messages = [];
    this.streamingPublicMessage = null;
    this.retiredStreams.clear();
    this.whisperMessages = [];
    this.pendingWhisper = null;
    this.streamingWhisper = null;
    this.pendingComposerPrefill = null;
    this.pendingFocusMessage = null;
    this.nextSequence = 0;
    this.unreadTalk = 0;
    this.unreadWhisper = 0;
    this.ui = waitingTableUi();
    this.hostBusy = false;
    this.hostSpeaking = false;
    this.hostPaused = false;
    this.hostAsking = [];
    this.resetCardViews();
    this.resetReaderAuthorization(true);
    this._readerAuthorizationPending = true;
    this.bookReloadPending = true;
    if (!silent) {
      this.pendingToast = AppState.RESYNC_TOAST_MESSAGE;
    }
    this.notify();
  }

  private applyTable(
    pub: Record<string, unknown> | 'notModified' | null,
    table: Record<string, unknown> | 'notModified' | null,
  ): boolean {
    let changed = false;
    if (pub && pub !== 'notModified') {
      // 目录与各响应已在提交之前完成身份校验，不允许消息反向改变本地身份。
      if (this.mergeCardViews(parseCardViews(pub.cardViews), Boolean(pub.cardViews && typeof pub.cardViews === 'object'))) {
        changed = true;
      }
      {
        const freshRaw = Array.isArray(pub.messages) ? pub.messages : [];
        const fresh = freshRaw.map((m) => parsePublicMessage(m as Record<string, unknown>));
        if (fresh.length > 0) {
          const prevNextSequence = this.nextSequence;
          const clearedPreview = this.settlePublicReplies(fresh);
          const { merged, addedCount, changed: msgChanged } = mergePublicMessages(this.messages, fresh);
          if (msgChanged || clearedPreview) {
            const prevMsgs = this.messages;
            this.messages = merged;
            if (this.section !== 'talk' && addedCount > 0) {
              this.unreadTalk += addedCount;
            }
            if (addedCount > 0 && prevNextSequence > 0 && !pub.resyncRequired && this.online) {
              this.notifyIncomingMentions(prevMsgs, fresh);
            }
            changed = true;
          }
        }
        if (typeof pub.nextSequence === 'number' && pub.nextSequence > this.nextSequence) {
          this.nextSequence = pub.nextSequence;
          // CurrentSessionPublicFeedSource.PageSize. Queue one more page only on progress.
          if (fresh.length >= 200) this.liveRefreshPending = true;
          changed = true;
        }
      }
      const host = (pub.host as Record<string, unknown> | undefined) ?? {};
      const nextHostBusy = host.busy === true;
      const nextHostSpeaking = host.speaking === true;
      const nextHostPaused = host.paused === true;
      if (this.hostBusy !== nextHostBusy) {
        this.hostBusy = nextHostBusy;
        changed = true;
      }
      if (this.hostSpeaking !== nextHostSpeaking) {
        this.hostSpeaking = nextHostSpeaking;
        changed = true;
      }
      if (this.hostPaused !== nextHostPaused) {
        this.hostPaused = nextHostPaused;
        changed = true;
      }
      const asking = Array.isArray(host.asking) ? host.asking.filter((x): x is string => typeof x === 'string') : [];
      if (this.hostAsking.join('\n') !== asking.join('\n')) {
        this.hostAsking = asking;
        changed = true;
      }
      if (typeof host.mentionOnly === 'boolean' && this.hostMentionOnly !== host.mentionOnly) {
        this.hostMentionOnly = host.mentionOnly;
        changed = true;
      }
    }
    // If the stream lost its final frame, only clear the interrupted preview
    // once the host confirms it is idle. A resumed stream clears the flag.
    if (pub && this.previewInterrupted && this.streamingPublicMessage && !this.hostBusy && !this.hostSpeaking) {
      this.streamingPublicMessage = null;
      this.previewInterrupted = false;
      changed = true;
    }
    if (table !== 'notModified') {
      const nextUi = table ? parseTableUi(table) : waitingTableUi();
      if (!tableUiEquals(this.ui, nextUi)) {
        this.ui = nextUi;
        changed = true;
      }
    }
    if (this.ui.reviewUnlocked && !this.truthUnlocked && !this.bookReloadPending) {
      this.bookReloadPending = true;
      changed = true;
    }
    return changed;
  }

  /** sH 开本揭晓后的第二步：由用户点「去选角色」进入选角。 */
  enterRolePick(): void {
    if (this.stage !== 'opened' && this.stage !== 'waitingStory') return;
    this.openedKey = storyOpenKey(this.catalog);
    this.leaveRole();
    this.notify();
  }

  private leaveRole(): void {
    this._readerAuthorizationPending = false;
    this.resetReaderAuthorization(true);
    this.myRoleId = null;
    this.readingStages = null;
    this.openedPages = 0;
    this.page = 1;
    this.handbookPage = 1;
    this.bookReloadPending = false;
    this.pendingComposerPrefill = null;
    this.pendingFocusMessage = null;
    this.resetCardViews();
    this.ui = waitingTableUi();
    this.recomputeStage();
  }

  private async loadBook(api: TabletApi): Promise<boolean> {
    const identity = captureTaskIdentity(this);
    const j = await api.json<Record<string, unknown>>('/tablet/role/book');
    if (!j || !identity || identity.api !== api || !isTaskIdentityCurrent(this, identity) ||
        typeof j.roleId !== 'string' || j.roleId.length === 0) return false;
    const progress = await readProgress(api);
    if (!isTaskIdentityCurrent(this, identity)) return false;
    this.book = parseRoleBook(j);
    this.myRoleId = j.roleId;
    void this.bindReaderNotes();
    this.rolePageCount = Number(j.sourcePageCount ?? 0);
    this.handbookImagePageCount = Number(j.publicHandbookPageCount ?? j.handbookPageCount ?? 0);
    this.handbookErrata = parseHandbookErrata(j.handbookErrata);
    this.handbookPageCount = this.handbookImagePageCount + this.handbookErrata.length;
    this.truthUnlocked = j.truthUnlocked === true;
    this.truthPageCount = this.truthUnlocked ? Number(j.truthPageCount ?? 0) : 0;
    if (!this.truthUnlocked || this.truthPageCount === 0) {
      this.viewingTruthInHandbook = false;
    }
    this.handbookPage = Math.min(Math.max(1, this.handbookPage), Math.max(1, this.handbookPageCount));
    this.truthPage = Math.min(Math.max(1, this.truthPage), Math.max(1, this.truthPageCount));
    this.openedPages = Number(j.openedPages ?? 0);
    if (this.handbookPageCount === 0 && this.truthPageCount === 0 && this.section === 'manual') {
      this.section = 'book';
    }
    this.readingProgress = {
      task: captureTaskIdentity(this)!, claim: parseReadingProgressIdentity(this.catalog.taskIdentity),
      identity: null, pendingPage: null, busy: false,
    };
    if (progress) this.restoreProgress(this.readingProgress, progress);
    this.readingStages = parseRoleReadingStagePlan(j.readingStages);
    this.confirmedReaderBook = j;
    return true;
  }

  private cardKey(cardId: string, side: string): string | null {
    const card = this.catalog.cards.find((c) => c.cardId === cardId);
    const hash = side === 'back' ? card?.backHash : card?.frontHash;
    return hash && /^[0-9a-f]{64}$/i.test(hash) ? `${cardId}|${side}|${hash.toLowerCase()}` : null;
  }

  private cardDownloadPath(path: string, hash: string): string {
    return `${path}?sessionId=${encodeURIComponent(this._sessionId ?? '')}&generation=${this._generation ?? this.catalog.generation}&expectedHash=${encodeURIComponent(hash)}`;
  }

  ownsOrFree(roleId: string): boolean {
    return !this.catalog.claimedRoles.has(roleId) || this.catalog.mine === roleId;
  }

  async claim(roleId: string, takeoverToken?: string): Promise<string | null> {
    if (this.claiming) return null;
    if (takeoverToken !== undefined && (!this.online || !this.api || this.stage !== 'pickRole'
      || seatTakeoverToken(this.catalog, roleId) !== takeoverToken)) {
      return '座位状态已变化，请刷新后重试';
    }
    const resumeReads = this.talkReads.pause();
    this.claiming = true;
    this.notify();
    try {
      const api = this.api;
      if (api) {
        try {
          const identity = captureTaskIdentity(this);
          const confirmation = takeoverToken ? '&takeoverToken=' + encodeURIComponent(takeoverToken) : '';
          const observeClaim = friction.request('claim', Date.now(), this.catalog.roles.findIndex(r => r.roleId === roleId));
          const response = await api.post(`/tablet/claim?roleId=${encodeURIComponent(roleId)}${confirmation}`);
          if (api !== this.api) return null;
          observeClaim(response.status);
          if (response.status === 409) {
            if (takeoverToken) {
              api.clearEtags();
              void this.poll();
              return '原平板已重新上线或座位已变化，未接管';
            }
            this.catalog.claimedRoles.add(roleId);
            this.notify();
            return '刚被别人选走了，换一个吧';
          }
          if (response.status === 200 && this.catalog.sessionStarted !== undefined) {
            const receipt = JSON.parse(await response.text()) as Record<string, unknown>;
            if (!identity || !isTaskIdentityCurrent(this, identity) || receipt.claimed !== true ||
                receipt.roleId !== roleId || (typeof receipt.sessionId === 'string' && receipt.sessionId !== this.catalog.sessionId)) {
              return '没选上，请再点一次';
            }
            this.setReleasedNotice(null);
            this.catalog = { ...this.catalog, mine: roleId,
              taskIdentity: this.catalog.taskIdentity && typeof receipt.claimEpoch === 'number'
                ? {...this.catalog.taskIdentity, roleId, claimEpoch:receipt.claimEpoch} : this.catalog.taskIdentity,
              claimedRoles: new Set([...this.catalog.claimedRoles, roleId]) };
            api.clearEtags();
            if (receipt.sessionStarted === false) {
              this.waitForSeats(roleId, this.seatKey(this.catalog, roleId,
                typeof receipt.claimEpoch === 'number' ? receipt.claimEpoch : undefined));
              return null;
            }
          }
          if (response.status !== 200 || !(await this.loadBook(api))) {
            if (api !== this.api) return null;
            return '没选上，请再点一次';
          }
          if (api !== this.api) return null;
          if (this.catalog.mine !== roleId) {
            this.catalog = {
              ...this.catalog,
              mine: roleId,
              claimedRoles: new Set([...this.catalog.claimedRoles, roleId]),
            };
          }
          this.recomputeStage();
          this.notify();
          // 局中换席无需等待下一轮自动刷新。未完成的旧轮询只能排队，不能替新席解锁。
          if (this.catalog.sessionStarted === true && !this.ui.phaseId) await this.refreshAfterTransition();
          return null;
        } catch {
          if (api !== this.api) return null;
          return '没连上电脑，请再点一次';
        }
      }
      await new Promise((r) => setTimeout(r, 320));
      if (this.api) return null;
      if (this.nextClaimTaken || this.catalog.claimedRoles.has(roleId)) {
        this.nextClaimTaken = false;
        this.catalog.claimedRoles.add(roleId);
        this.notify();
        return '刚被别人选走了，换一个吧';
      }
      this.catalog.claimedRoles.add(roleId);
      this.myRoleId = roleId;
      void this.bindReaderNotes();
      this.openedPages = 1;
      this.page = 1;
      this.recomputeStage();
      this.notify();
      return null;
    } finally {
      this.claiming = false;
      resumeReads();
      this.notify();
    }
  }

  private normalizeAttachedCardIds(attachedCardId?: string, attachedCardIds?: string[]): string[] {
    const raw = [
      ...(Array.isArray(attachedCardIds) ? attachedCardIds : []),
      ...(attachedCardId ? [attachedCardId] : []),
    ];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of raw) {
      const id = item.trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out;
  }

  private buildAttachedCardBlocks(text: string, attachedCardIds?: string | string[]): ChatMessageBlock[] | undefined {
    const ids = Array.isArray(attachedCardIds)
      ? attachedCardIds
      : attachedCardIds
        ? [attachedCardIds]
        : [];
    if (ids.length === 0) return undefined;
    const cards = ids
      .map((id) => this.catalog.cards.find((c) => c.cardId === id && c.isAvailable))
      .filter((c): c is NonNullable<typeof c> => Boolean(c))
      .map((card) => ({
        cardId: card.cardId,
        label: card.displayName,
        hasBack: card.hasBack,
      }));
    if (cards.length === 0) return undefined;
    return [
      { kind: 'text', text },
      {
        kind: 'clue_card',
        cards,
      },
    ];
  }

  async say(
    text: string,
    options?: {
      attachedCardId?: string;
      attachedCardIds?: string[];
      recordingId?: string;
      recordingSeq?: number;
    },
  ): Promise<{ ok: boolean; message: string }> {
    const cardIds = this.normalizeAttachedCardIds(options?.attachedCardId, options?.attachedCardIds);
    const attachedCardId = cardIds[0];
    const api = this.api;
    if (!api) {
      const blocks = this.buildAttachedCardBlocks(text, cardIds);
      this.messages = [
        ...this.messages,
        {
          sequence: this.messages.length + 1,
          author: 'Player',
          kind: 'PlayerSpeech',
          text,
          createdAt: new Date(),
          ...(blocks ? { blocks } : {}),
        },
      ];
      this.notify();
      return { ok: true, message: '已发送' };
    }
    try {
      const identity = captureTaskIdentity(this)!;
      const body: SayRequestPayload = { text };
      if (identity.sessionId && identity.generation !== null && identity.roleId) {
        body.sessionId = identity.sessionId;
        body.generation = identity.generation;
        body.roleId = identity.roleId;
      }
      if (cardIds.length > 1) {
        body.attachedCardIds = cardIds;
        body.attachedCardId = cardIds[0];
      } else if (attachedCardId) {
        body.attachedCardId = attachedCardId;
      }
      if (options?.recordingId) body.recordingId = options.recordingId;
      if (options?.recordingSeq !== undefined) body.recordingSeq = options.recordingSeq;
      const response = await api.say(body);
      let j: Record<string, unknown> | null = null;
      try {
        const rawText = await response.text();
        const parsed: unknown = rawText ? JSON.parse(rawText) : null;
        if (isRecord(parsed)) j = parsed;
      } catch {
        j = null;
      }
      if (!isTaskIdentityCurrent(this, identity)) {
        return { ok: false, message: '对局或角色已变化，请重新同步后再发言' };
      }
      if (j?.code === 'STALE_SESSION') this.requestTableResync(true);
      const httpFailed = typeof response.status === 'number' && response.status >= 400;
      const ok = !httpFailed && j?.ok === true;
      if (ok) {
        if (j?.code !== 'POSTED') {
          this.hostBusy = true;
        }
        this.notify();
      }
      const fallbackMessage = response.status === 403
        ? '没有权限附带所选线索卡（403）'
        : response.status === 400
          ? '发送内容或附带线索卡格式无效（400）'
          : '没发出去，请再试一次';
      return { ok, message: typeof j?.message === 'string' && j.message.trim() ? j.message : fallbackMessage };
    } catch {
      return { ok: false, message: '没连上电脑，请稍后再发' };
    }
  }

  private notifyIncomingMentions(prevMessages: readonly PublicMessage[], incoming: readonly PublicMessage[]): void {
    const myRole = this.myRole;
    const myName = myRole?.displayName?.trim();
    if (!myName) return;
    const prevIds = new Set(prevMessages.map((m) => m.messageId || String(m.sequence)));
    for (const msg of incoming) {
      const key = msg.messageId || String(msg.sequence);
      if (prevIds.has(key) || this.seenMentionMessageKeys.has(key)) continue;
      const resolved = resolvePublicSpeaker(msg, {
        roles: this.catalog.roles,
        mine: this.myRoleId,
        online: Boolean(this.api),
      });
      if (resolved.side === 'me' || resolved.side === 'system') continue;
      const hasMention = splitMentions(resolved.displayText, [myName]).some((seg) => seg.isMention);
      if (!hasMention) continue;
      this.seenMentionMessageKeys.add(key);
      if (Platform.OS !== 'web') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
      if (this.section !== 'talk') {
        const who = resolved.side === 'host' ? '主持人' : (resolved.speakerName || '有人');
        this.pendingMentionToast = `${who} @ 了你`;
      }
    }
  }

  async requestHint(topic?: string): Promise<{ ok: boolean; message: string }> {
    if (!this.myRoleId) {
      return { ok: false, message: '请先认领角色' };
    }
    if (this.hostBusy) {
      return { ok: false, message: '主持正在回应' };
    }
    const api = this.api;
    if (!api) {
      return { ok: true, message: '已请求提示' };
    }
    const identity = captureTaskIdentity(this);
    if (!identity || !identity.sessionId || identity.generation === null || !identity.roleId) {
      return { ok: false, message: '连上主持电脑并认领角色后可要提示' };
    }
    try {
      const payload: HintRequestPayload = {
        sessionId: identity.sessionId,
        generation: identity.generation,
        roleId: identity.roleId,
      };
      if (topic) payload.topic = topic;
      const response = await api.requestHint(payload);
      const j = JSON.parse(await response.text()) as Record<string, unknown>;
      if (!isTaskIdentityCurrent(this, identity)) {
        return { ok: false, message: '对局或角色已变化，请重新同步后再试' };
      }
      if (j.code === 'STALE_SESSION') this.requestTableResync(true);
      const ok = j.ok === true;
      if (ok) {
        if (j?.code !== 'POSTED') {
          this.hostBusy = true;
        }
        this.notify();
      }
      return { ok, message: typeof j.message === 'string' ? j.message : ok ? '已请求提示' : '暂时无法要提示，请稍后再试' };
    } catch {
      return { ok: false, message: '没连上电脑，请稍后再试' };
    }
  }

  async whisper(
    text: string,
    options?: { attachedCardId?: string; attachedCardIds?: string[]; requestId?: string },
  ): Promise<{ ok: boolean; message: string }> {
    const trimmed = text.trim();
    if (trimmed.length === 0) return { ok: false, message: '说点什么再发送。' };
    if (trimmed.length > MAX_MESSAGE_LENGTH) return { ok: false, message: `单条最多 ${MAX_MESSAGE_LENGTH} 字。` };
    const cardIds = this.normalizeAttachedCardIds(options?.attachedCardId, options?.attachedCardIds);
    const attachedCardId = cardIds[0];
    if (this.showDemoMode && !this.api && this.myRoleId) {
      const baseSeq = (this.whisperMessages[this.whisperMessages.length - 1]?.sequence ?? 0) + 1;
      const blocks = this.buildAttachedCardBlocks(trimmed, cardIds);
      const userMsg: PrivateMessage = {
        sequence: baseSeq,
        role: 'user',
        text: trimmed,
        createdAt: new Date(),
        ...(blocks ? { blocks } : {}),
      };
      const replyMsg: PrivateMessage = {
        sequence: baseSeq + 1,
        role: 'assistant',
        text: cardIds.length > 0
          ? '收到你引用的线索，这是仅对当前角色可见的私聊提示。'
          : '收到，这条私聊内容不会播报到公屏。',
        createdAt: new Date(),
      };
      this.whisperMessages = mergePrivateMessages(this.whisperMessages, [userMsg, replyMsg]);
      this.notify();
      return { ok: true, message: '已发送私聊' };
    }
    const identity = captureTaskIdentity(this);
    if (!identity || !identity.sessionId || identity.generation === null || !identity.roleId) {
      return { ok: false, message: '连上主持电脑并认领角色后可私聊。' };
    }

    const requestId = options?.requestId?.trim() || undefined;
    const baseSequence = this.whisperMessages.reduce((max, m) => Math.max(max, m.sequence), 0);
    if (requestId) {
      this.pendingWhisper = {
        requestId,
        text: trimmed,
        attachedCardIds: cardIds,
        createdAt: new Date(),
        baseSequence,
      };
      this.streamingWhisper = null;
      this.notify();
    }

    const clearPending = () => {
      if (!requestId) return;
      let cleared = false;
      if (this.pendingWhisper?.requestId === requestId) {
        this.pendingWhisper = null;
        cleared = true;
      }
      if (this.streamingWhisper?.requestId === requestId) {
        this.streamingWhisper = null;
        cleared = true;
      }
      if (cleared) this.notify();
    };

    try {
      const response = await identity.api.whisper({
        text: trimmed,
        sessionId: identity.sessionId,
        generation: identity.generation,
        roleId: identity.roleId,
        ...(requestId ? { requestId } : {}),
        ...(cardIds.length > 1
          ? { attachedCardIds: cardIds, attachedCardId }
          : attachedCardId
            ? { attachedCardId }
            : {}),
      });
      let payload: unknown = null;
      try {
        const rawText = await response.text();
        payload = rawText ? JSON.parse(rawText) : null;
      } catch {
        payload = null;
      }
      if (!isTaskIdentityCurrent(this, identity)) {
        clearPending();
        return { ok: false, message: '对局或角色已变化，请重新同步后再私聊。' };
      }
      if (requestId && this.confirmedWhisperRequests.delete(requestId)) {
        clearPending();
        return { ok: true, message: '已发送私聊' };
      }
      const record = isRecord(payload) ? payload : null;
      if (record?.code === 'STALE_SESSION') this.requestTableResync(true);
      const httpFailed = typeof response.status === 'number' && response.status >= 400;
      if (httpFailed || !record || record.ok !== true) {
        clearPending();
        const fallbackMessage = response.status === 403
          ? '没有权限附带所选线索卡（403）'
          : response.status === 400
            ? '发送内容或附带线索卡格式无效（400）'
            : '私聊没有发出去，请重试。';
        return {
          ok: false,
          message: typeof record?.message === 'string' && record.message.trim() ? record.message : fallbackMessage,
        };
      }

      const reply = parsePrivateMessages([record.reply])[0];
      if (!reply || reply.role !== 'assistant' || reply.sequence < 2) {
        clearPending();
        return { ok: false, message: '电脑没有返回有效的私聊回复。' };
      }
      const userBlocks = this.buildAttachedCardBlocks(trimmed, cardIds);
      const userMessage: PrivateMessage = {
        sequence: reply.sequence - 1,
        role: 'user',
        text: trimmed,
        createdAt: reply.createdAt,
        ...(userBlocks ? { blocks: userBlocks } : {}),
      };
      if (requestId && this.pendingWhisper?.requestId === requestId) {
        this.pendingWhisper = null;
      }
      if (requestId && this.streamingWhisper?.requestId === requestId) {
        this.streamingWhisper = null;
      }
      this.whisperMessages = mergePrivateMessages(this.whisperMessages, [userMessage, reply]);
      this.notify();
      return { ok: true, message: '已发送私聊' };
    } catch {
      if (requestId && this.confirmedWhisperRequests.delete(requestId)) {
        clearPending();
        return { ok: true, message: '已发送私聊' };
      }
      clearPending();
      return { ok: false, message: '没连上电脑，请稍后再私聊。' };
    }
  }

  private recordConfirmedWhisperRequest(requestId: string): void {
    this.confirmedWhisperRequests.add(requestId);
    if (this.confirmedWhisperRequests.size > 64) {
      const oldest = this.confirmedWhisperRequests.values().next().value;
      if (oldest !== undefined) this.confirmedWhisperRequests.delete(oldest);
    }
  }

  private async refreshAfterTransition(): Promise<void> {
    this.talkReads.awaitSnapshot();
    // An older poll may complete after this action. Queue a truly fresh one in that case.
    if (this.pollingForTransport === this.transportToken) this.liveRefreshPending = true;
    await this.refreshNow();
  }

  async executeFlow(
    kind: string,
    overrides?: {
      sessionId?: string;
      contentGeneration?: number;
      phaseId?: string;
      expectedRevision?: number;
      overrideCheckpointGate?: boolean;
    },
  ): Promise<{ ok: boolean; message: string }> {
    const api = this.api;
    if (!api) return { ok: false, message: '未连上电脑' };
    const resumeReads = this.talkReads.pause();
    try {
      const opId = `flow-${Date.now()}`;
      const response = await api.post('/tablet/flow', {
        kind,
        operationId: opId,
        sessionId: overrides?.sessionId ?? this.ui.sessionId,
        contentGeneration: overrides?.contentGeneration ?? this.ui.contentGeneration,
        phaseId: overrides?.phaseId ?? this.ui.phaseId,
        expectedRevision: overrides?.expectedRevision ?? this.ui.revision,
        ...(kind === 'Advance' && overrides?.overrideCheckpointGate ? {overrideCheckpointGate:true} : {}),
      });
      const j = JSON.parse(await response.text()) as Record<string, unknown>;
      const ok = j.ok === true;
      const staleConflict =
        response.status === 409 ||
        j.code === 'STALE_CONTEXT' ||
        j.code === 'STALE_REVISION' ||
        j.code === 'STALE_SESSION' ||
        j.code === 'ACTION_UNAVAILABLE';
      if ((ok || staleConflict) && api === this.api) await this.refreshAfterTransition();
      return { ok, message: typeof j.message === 'string' ? j.message : '操作失败' };
    } catch {
      return { ok: false, message: '没连上电脑，请稍后再试' };
    } finally {
      if (resumeReads() && this.api === api) this.notify();
    }
  }

  async fetchPackages(requireCurrent = false): Promise<PackageSummary[]> {
    // 老入口沿用空列表约定；大厅要区分真正空库和暂时取不到。
    const unavailable = (): PackageSummary[] => {
      if (requireCurrent) throw new Error('暂时无法读取剧本列表');
      return [];
    };
    if (!this.api) return unavailable();
    const api = this.api;
    const identity = captureTaskIdentity(this);
    const resp = await api.json<Record<string, unknown>>('/tablet/packages');
    if (!identity || !isTaskIdentityCurrent(this, identity)) return unavailable();
    if (resp?.resyncRequired === true) { this.handleTransientResync(api, resp.transitioning === true); return unavailable(); }
    if (!Array.isArray(resp?.packages) || resp.ok === false) return unavailable();
    const raw = resp.packages;
    return raw.map((item) => {
      const p = item as Record<string, unknown>;
      return {
        id: String(p.id ?? ''),
        publicCoverUrl: typeof p.publicCoverUrl === 'string' ? p.publicCoverUrl : null,
        title: String(p.title ?? ''),
        playerCount: Number(p.playerCount ?? 0),
        durationMinutes: typeof p.durationMinutes === 'number' ? p.durationMinutes : null,
        synopsis: typeof p.synopsis === 'string' ? p.synopsis : null,
        roles: Array.isArray(p.roles) ? p.roles.filter(isRecord).map((role) => ({
          name: String(role.name ?? ''),
          description: String(role.description ?? ''),
          imageUrl: typeof role.imageUrl === 'string' && role.imageUrl.startsWith('data:image/jpeg;base64,')
            ? role.imageUrl : null,
        })) : [],
      };
    });
  }

  adminActionContext(): AdminActionContext {
    const lobby = this.catalog.storyState === 'None';
    const identity = this.catalog.taskIdentity;
    return {
      sessionId: lobby ? (identity?.sessionId ?? '') : this.ui.sessionId,
      contentGeneration: lobby ? this.catalog.generation : this.ui.contentGeneration,
      phaseId: lobby ? '' : this.ui.phaseId,
      expectedRevision: lobby ? 0 : this.ui.revision,
      roleId: identity?.roleId,
      claimEpoch: identity?.claimEpoch,
      transitionEpoch: identity?.transitionEpoch,
      instanceId: identity?.instanceId,
      correctionId: this.ui.hostActions?.correctionId,
    };
  }

  async adminAction(
    action:
      | 'open'
      | 'restart'
      | 'end'
      | 'opening'
      | 'ask-status'
      | 'ask-rules'
      | 'replay'
      | 'confirm-correction'
      | 'dismiss-correction',
    packageId?: string,
    captured: AdminActionContext = this.adminActionContext(),
  ): Promise<{ ok: boolean; message: string }> {
    const api = this.api;
    if (!api) return { ok: false, message: '未连上电脑' };
    const changing = action === 'end' || action === 'restart' || action === 'open' || action === 'confirm-correction';
    const isLobbyOpen = action === 'open' && captured.phaseId === '' && captured.expectedRevision === 0;
    const operationId = `admin-${newRandomHex32()}`;
    const resumeReads = changing ? this.talkReads.pause() : null;
    const postAdmin = async (ctx: AdminActionContext) => {
      const body: Record<string, unknown> = {
        action,
        ...ctx,
        operationId,
      };
      if (packageId) {
        body.packageId = packageId;
      }
      const response = await api.post('/tablet/administration', body);
      const data = JSON.parse(await response.text()) as Record<string, unknown>;
      return { status: response.status, data };
    };
    const identityChanged = (a: AdminActionContext, b: AdminActionContext) =>
      a.sessionId !== b.sessionId ||
      a.contentGeneration !== b.contentGeneration ||
      a.roleId !== b.roleId ||
      a.claimEpoch !== b.claimEpoch ||
      a.transitionEpoch !== b.transitionEpoch ||
      a.instanceId !== b.instanceId;
    try {
      let { status, data } = await postAdmin(captured);
      let ok = data.ok === true;
      if (api === this.api && (ok || data.code === 'STALE_SESSION' || data.code === 'STALE_CONTEXT')) {
        if (data.code === 'STALE_SESSION') {
          api.clearEtags();
        }
        if (changing) await this.refreshAfterTransition();
        else await this.refreshNow();
      }
      if (
        !ok &&
        isLobbyOpen &&
        status === 409 &&
        data.code === 'STALE_SESSION' &&
        api === this.api &&
        this.catalog.storyState === 'None' &&
        this.isAdmin
      ) {
        const refreshed = this.adminActionContext();
        if (
          refreshed.phaseId === '' &&
          refreshed.expectedRevision === 0 &&
          identityChanged(captured, refreshed)
        ) {
          ({ status, data } = await postAdmin(refreshed));
          ok = data.ok === true;
          if (api === this.api && (ok || data.code === 'STALE_SESSION' || data.code === 'STALE_CONTEXT')) {
            if (data.code === 'STALE_SESSION') {
              api.clearEtags();
            }
            await this.refreshAfterTransition();
          }
        }
      }
      return { ok, message: typeof data.message === 'string' ? data.message : '操作失败' };
    } catch {
      return { ok: false, message: '未收到结果，请刷新后检查当前状态。' };
    } finally {
      if (resumeReads?.() && this.api === api) this.notify();
    }
  }

  async takeoverAdmin(pin: string): Promise<import('./api').AdminTakeoverResult> {
    const api = this.api;
    if (!api) {
      return {
        ok: false,
        isAdmin: false,
        code: 'NETWORK_ERROR',
        message: '未连上电脑，请先检查局域网连接。',
      };
    }
    const result = await api.takeoverAdmin(pin);
    if (result.ok && api === this.api) {
      await this.refreshNow();
    }
    return result;
  }

  setViewingTruthInHandbook(value: boolean): void {
    if (!this.truthUnlocked || this.truthPageCount === 0) {
      this.viewingTruthInHandbook = false;
    } else {
      this.viewingTruthInHandbook = value;
    }
    this.notify();
  }

  setTruthPage(p: number): void {
    this.truthPage = Math.min(Math.max(1, p), Math.max(1, this.truthPageCount));
    this.notify();
  }

  stopSpeaking(): void {
    void this.api?.post('/tablet/say/stop').catch(() => {});
    if (!this.api) {
      this.hostSpeaking = false;
      this.hostPaused = false;
      this.notify();
    }
  }

  async pauseSpeaking(): Promise<{ ok: boolean; message?: string }> {
    const api = this.api;
    if (!api) {
      this.hostPaused = true;
      this.notify();
      return { ok: true };
    }
    try {
      const res = await api.pauseSpeaking();
      if (res.status === 404) {
        return { ok: false, message: '请先更新电脑端' };
      }
      let data: Record<string, unknown> | null = null;
      try {
        const raw = await res.text();
        const parsed: unknown = raw ? JSON.parse(raw) : null;
        data = isRecord(parsed) ? parsed : null;
      } catch {
        data = null;
      }
      if (res.status === 200 && data?.ok === true) {
        this.hostPaused = Boolean(data.paused ?? true);
        this.notify();
        return { ok: true };
      }
      return {
        ok: false,
        message: typeof data?.message === 'string' && data.message.trim() ? data.message : '暂停失败，请重试',
      };
    } catch {
      return { ok: false, message: '暂停失败，请检查网络连接' };
    }
  }

  async resumeSpeaking(): Promise<{ ok: boolean; message?: string }> {
    const api = this.api;
    if (!api) {
      this.hostPaused = false;
      this.notify();
      return { ok: true };
    }
    try {
      const res = await api.resumeSpeaking();
      if (res.status === 404) {
        return { ok: false, message: '请先更新电脑端' };
      }
      let data: Record<string, unknown> | null = null;
      try {
        const raw = await res.text();
        const parsed: unknown = raw ? JSON.parse(raw) : null;
        data = isRecord(parsed) ? parsed : null;
      } catch {
        data = null;
      }
      if (res.status === 200 && data?.ok === true) {
        this.hostPaused = Boolean(data.paused ?? false);
        this.notify();
        return { ok: true };
      }
      return {
        ok: false,
        message: typeof data?.message === 'string' && data.message.trim() ? data.message : '继续播报失败，请重试',
      };
    } catch {
      return { ok: false, message: '继续播报失败，请检查网络连接' };
    }
  }

  async replayMessage(messageId: string): Promise<{ ok: boolean; message: string }> {
    if (!this.online) {
      return { ok: false, message: '当前离线，无法重播' };
    }
    const identity = captureTaskIdentity(this);
    if (!identity || !identity.sessionId || identity.generation === null || !identity.roleId) {
      return { ok: false, message: '连上主持电脑并认领角色后可重播' };
    }
    try {
      const res = await identity.api.replayMessage({
        sessionId: identity.sessionId,
        generation: identity.generation,
        roleId: identity.roleId,
        messageId,
      });
      let data: Record<string, unknown> | null = null;
      try {
        const raw = await res.text();
        const parsed: unknown = raw ? JSON.parse(raw) : null;
        data = isRecord(parsed) ? parsed : null;
      } catch {
        data = null;
      }
      if (!isTaskIdentityCurrent(this, identity)) {
        return { ok: false, message: '对局或角色已变化' };
      }
      if (res.status === 404) {
        if (data?.code === 'NOT_REPLAYABLE') {
          return {
            ok: false,
            message: typeof data.message === 'string' && data.message.trim() ? data.message : '该消息暂不支持重播',
          };
        }
        return { ok: false, message: '请先更新电脑端' };
      }
      if (res.status === 409) {
        if (data?.code === 'STALE_SESSION') this.requestTableResync(true);
        return {
          ok: false,
          message: typeof data?.message === 'string' && data.message.trim()
            ? data.message
            : data?.code === 'BUSY'
              ? '主持人正在忙碌，请稍后再试'
              : '对局状态已变化，请刷新',
        };
      }
      if (res.status >= 400 || data?.ok !== true) {
        return {
          ok: false,
          message: typeof data?.message === 'string' && data.message.trim() ? data.message : '重播失败，请重试',
        };
      }
      return { ok: true, message: '' };
    } catch {
      return { ok: false, message: '没连上电脑，重播失败' };
    }
  }

  release(): void {
    this.talkReads.replace();
    void this.api?.post('/tablet/release').catch(() => {});
    if (this.myRoleId) this.catalog.claimedRoles.delete(this.myRoleId);
    if (this.catalog.mine !== null) this.catalog = { ...this.catalog, mine: null };
    this.clearSeatState();
    this.notify();
  }

  // Remote release and takeover must not send a release or clear the new owner's seat.
  private closeReaderModes(): void {
    this.immersive = false;
    this.readerJumpOpen = false;
    this.readerPenOpen = false;
    if (this.pencilToolPickerVisible) {
      this.pencilToolPickerVisible = false;
      void PencilKitBridge.setToolPickerVisible(false);
    }
  }

  private clearSeatState(): void {
    this.clearWaitingSeats();
    this.passedSeatKey = null;
    void setPref('localdm.admittedSeat', '');
    this.resetReaderAuthorization(true);
    this.api?.clearEtags();
    this._readerAuthorizationPending = false;
    this.book = emptyRoleBook();
    this.rolePageCount = 0;
    this.myRoleId = null;
    void this.readerNotes.bind(null, null);
    this.unbindBoardScopes();
    this.page = 1;
    this.handbookPage = 1;
    this.openedPages = 0;
    this.section = 'book';
    this.closeReaderModes();
    this.roleSheetOpen = false;
    this.phaseSheetOpen = false;
    this.readingSheetOpen = false;
    this.cardViewerOpen = false;
    this.bookReloadPending = false;
    this.messages = [];
    this.streamingPublicMessage = null;
    this.retiredStreams.clear();
    this.whisperMessages = [];
    this.pendingWhisper = null;
    this.streamingWhisper = null;
    this.pendingComposerPrefill = null;
    this.pendingFocusMessage = null;
    this.resetCardViews();
    this.nextSequence = 0;
    this.resetScratchpad();
    this.unreadTalk = 0;
    this.unreadWhisper = 0;
    this.hasNewCards = false;
    this.hostBusy = false;
    this.hostSpeaking = false;
    this.hostPaused = false;
    this.hostAsking = [];
    this.ui = waitingTableUi();
    this.openedKey = storyOpenKey(this.catalog);
    this.recomputeStage();
  }

  select(s: Section): void {
    const next = s === 'whisper' && !this.myRoleId ? 'talk' : s;
    const prev = this.section;
    this.section = next;
    this.closeReaderModes();
    if (next === 'talk') this.unreadTalk = 0;
    if (next === 'whisper') this.unreadWhisper = 0;
    if (next === 'cards') this.hasNewCards = false;
    if (prev === 'board' && next !== 'board') {
      this.sharedBoard.setViewing(false);
      void this.sharedBoard.sendPresence(false, false);
    }
    this.notify();
  }

  jumpToCard(cardId: string): void {
    const trimmed = cardId.trim();
    if (!trimmed) return;
    this.pendingFocusCardId = trimmed;
    this.select('cards');
  }

  clearPendingFocusCard(): void {
    if (this.pendingFocusCardId === null) return;
    this.pendingFocusCardId = null;
    this.notify();
  }

  jumpToMessage(channel: 'talk' | 'whisper', sequence?: number): void {
    if (typeof sequence === 'number' && Number.isFinite(sequence)) {
      this.pendingFocusMessage = { channel, sequence: Math.trunc(sequence) };
    } else {
      this.pendingFocusMessage = null;
    }
    this.select(channel);
  }

  consumePendingFocusMessage(channel: 'talk' | 'whisper'): number | null {
    const current = this.pendingFocusMessage;
    if (!current || current.channel !== channel) return null;
    this.pendingFocusMessage = null;
    this.notify();
    return current.sequence;
  }

  askHostWithCard(cardId: string, target: 'talk' | 'whisper' = 'talk'): void {
    const trimmed = cardId.trim();
    if (!trimmed) return;
    this.pendingComposerPrefill = {
      id: ++this.composerPrefillSeq,
      target,
      cardId: trimmed,
      mentionHost: target === 'talk',
    };
    this.select(target);
  }

  prefillComposer(prefill: Omit<ComposerPrefill, 'id'>): void {
    this.pendingComposerPrefill = {
      ...prefill,
      id: ++this.composerPrefillSeq,
    };
    this.notify();
  }

  consumeComposerPrefill(target: 'talk' | 'whisper'): ComposerPrefill | null {
    const current = this.pendingComposerPrefill;
    if (!current || current.target !== target) return null;
    this.pendingComposerPrefill = null;
    this.notify();
    return current;
  }

  async shareCardViaWhisper(
    card: ClueCard,
    targetRole: Role,
  ): Promise<{ ok: boolean; message: string }> {
    if (!card.isAvailable) {
      return { ok: false, message: '这张线索卡已收回，无法出示' };
    }
    const targetRoleId = targetRole.roleId.trim();
    const myRole = this.myRoleId ?? this.catalog.mine ?? null;
    if (!targetRoleId) {
      return { ok: false, message: '请选择要出示线索的目标角色' };
    }
    if (myRole && targetRoleId === myRole) {
      return { ok: false, message: '不能把线索卡私聊出示给自己' };
    }
    const roleName = targetRole.displayName.trim() || targetRoleId;
    const cardLabel = card.displayName.trim() || `线索 ${card.sourceOrder}`;

    if (this.showDemoMode) {
      const nextSeq = (this.whisperMessages[this.whisperMessages.length - 1]?.sequence ?? 0) + 1;
      const text = `我给 ${roleName} 看了线索「${cardLabel}」`;
      const sentMsg: PrivateMessage = {
        sequence: nextSeq,
        role: 'user',
        text,
        createdAt: new Date(),
        blocks: [
          { kind: 'text', text },
          { kind: 'clue_card', cards: [{ cardId: card.cardId, label: cardLabel, hasBack: card.hasBack }] },
        ],
      };
      this.whisperMessages = mergePrivateMessages(this.whisperMessages, [sentMsg]);
      this.notify();
      return { ok: true, message: `已通过私聊发给 ${roleName}` };
    }

    const identity = captureTaskIdentity(this);
    if (!identity || !this.online) {
      return { ok: false, message: '当前未连接到电脑主持台，暂无法出示线索卡' };
    }
    if (!identity.roleId) {
      return { ok: false, message: '请先认领角色后再出示线索卡' };
    }
    if (!identity.sessionId || identity.generation === null) {
      return { ok: false, message: '当前尚未同步对局状态，请稍后重试' };
    }
    if (identity.roleId === targetRoleId) {
      return { ok: false, message: '不能把线索卡私聊出示给自己' };
    }

    try {
      const response = await identity.api.shareCardWhisper({
        targetRoleId,
        cardId: card.cardId,
        sessionId: identity.sessionId,
        generation: identity.generation,
        roleId: identity.roleId,
      });
      if (!isTaskIdentityCurrent(this, identity)) {
        return { ok: false, message: '对局或角色已变化，请重新同步后再试' };
      }
      const rawBody = await response.text();
      let parsed: unknown = null;
      if (rawBody.trim().length > 0) {
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          parsed = null;
        }
      }
      const record = isRecord(parsed) ? parsed : null;
      const ok = response.status >= 200 && response.status < 300 && record?.ok !== false;
      if (!ok) {
        const errMsg =
          typeof record?.message === 'string' && record.message.trim().length > 0
            ? record.message.trim()
            : '私聊出示线索卡失败，请稍后重试';
        return { ok: false, message: errMsg };
      }
      const sentRaw = record?.sentMessage;
      if (isRecord(sentRaw)) {
        const sentMsg = parsePrivateMessage(sentRaw);
        if (sentMsg) {
          this.whisperMessages = mergePrivateMessages(this.whisperMessages, [sentMsg]);
          this.notify();
        }
      }
      const okMsg =
        typeof record?.message === 'string' && record.message.trim().length > 0
          ? record.message.trim()
          : `已通过私聊发给 ${roleName}`;
      return { ok: true, message: okMsg };
    } catch {
      return { ok: false, message: '网络异常，线索卡未能发出，请稍后重试' };
    }
  }

  /** 附过这张卡的消息。everyone 时连别人在公聊里说的一起给，私聊始终只有自己的。 */
  relatedMessagesForCard(cardId: string, everyone = false): CardRelatedMessage[] {
    const trimmed = cardId.trim();
    if (!trimmed) return [];
    const mine = this.catalog.mine ?? this.myRoleId;
    const out: CardRelatedMessage[] = [];
    const hasCardBlock = (blocks?: readonly ChatMessageBlock[]) =>
      Boolean(blocks?.some((b) => b.kind === 'clue_card' && b.cards.some((c) => c.cardId === trimmed)));

    if (mine) {
      for (const msg of this.messages) {
        const speaker = resolvePublicSpeaker(msg, {
          roles: this.catalog.roles,
          mine,
          online: this.online,
        });
        const me = speaker.side === 'me';
        if (!(me || (everyone && speaker.speakerName)) || !hasCardBlock(msg.blocks)) continue;
        out.push({
          id: `talk:${msg.messageId ?? msg.sequence}`,
          channel: 'talk',
          sequence: msg.sequence,
          text: speaker.displayText,
          createdAt: msg.createdAt,
          ...(me ? null : { speaker: { roleId: speaker.roleId, name: speaker.speakerName! } }),
        });
      }
    }

    for (const msg of this.whisperMessages) {
      if (msg.role !== 'user' || !hasCardBlock(msg.blocks)) continue;
      out.push({
        id: `whisper:${msg.sequence}`,
        channel: 'whisper',
        sequence: msg.sequence,
        text: msg.text,
        createdAt: msg.createdAt,
      });
    }

    out.sort((a, b) => {
      const ta = a.createdAt instanceof Date ? a.createdAt.getTime() : 0;
      const tb = b.createdAt instanceof Date ? b.createdAt.getTime() : 0;
      if (tb !== ta) return tb - ta;
      return b.sequence - a.sequence;
    });
    return out;
  }

  jumpToPage(mode: 'role' | 'manual', page: number): void {
    const targetPage = Math.max(1, Math.trunc(page));
    if (mode === 'role') {
      this.setPage(targetPage);
      this.select('book');
      return;
    }
    if (this.handbookPageCount > 0) {
      this.viewingTruthInHandbook = false;
    }
    this.setHandbookPage(targetPage);
    this.select('manual');
  }

  setPage(p: number): void {
    this.page = Math.min(Math.max(1, p), Math.max(1, this.rolePageCount));
    this.saveProgress();
    this.notify();
  }

  private saveProgress(): void {
    const sync = this.readingProgress;
    if (!sync || !isTaskIdentityCurrent(this, sync.task)) return;
    sync.pendingPage = this.page;
    if (sync.identity) void this.flushReadingProgress(sync);
  }

  private restoreProgress(sync: ReadingProgressSync, data: Record<string, unknown>): void {
    const identity = parseReadingProgressIdentity(data.identity);
    if (!identity || identity.roleId !== this.myRoleId || identity.sessionId !== (this._sessionId ?? '') ||
        identity.generation !== this._generation) {
      this.readingProgress = null;
      return;
    }
    // A missed release + reacquisition can keep the same role ID while replacing the claim.
    const claim = sync.claim;
    if (claim && (claim.claimEpoch !== identity.claimEpoch || claim.instanceId !== identity.instanceId ||
        claim.transitionEpoch !== identity.transitionEpoch || claim.roleId !== identity.roleId)) {
      sync.pendingPage = null;
    }
    sync.claim = identity;
    sync.identity = identity;
    // A local turn while reconnecting is newer than the page on the host.
    if (sync.pendingPage !== null || !isRecord(data.settings)) return;
    const savedPage = Number(data.settings.sourcePageNumber ?? 1);
    if (!Number.isSafeInteger(savedPage)) return;
    this.page = Math.min(Math.max(1, savedPage), Math.max(1, this.rolePageCount));
    if (this.page > 1) this.pendingToast = `已回到第 ${readerPaging(this).current} 页，上次读到这里`;
  }

  private async flushReadingProgress(sync: ReadingProgressSync): Promise<void> {
    const current = () => this.readingProgress === sync && isTaskIdentityCurrent(this, sync.task);
    if (sync.busy || !this.online || !current() || (sync.identity && sync.pendingPage === null)) return;
    sync.busy = true;
    try {
      if (!sync.identity) {
        const progress = await readProgress(sync.task.api);
        if (!progress || !current()) return;
        const previousPage = this.page;
        this.restoreProgress(sync, progress);
        if (this.page !== previousPage) this.notify();
      }
      // One in-flight write per claim. Coalesce successive turns, including turns backwards.
      while (current() && this.online && sync.identity && sync.pendingPage !== null) {
        const page = sync.pendingPage;
        const response = await sync.task.api.post('/tablet/role/progress', {
          characterOffset: 0, fontSize: 19, lineSpacing: '1.95', focusMode: false, preferText: false,
          sourcePageNumber: page, identity: sync.identity,
        });
        if (response.status === 409 || response.status === 404 || response.status === 403) {
          // A rejected claim must never rebind its queued page to another reader.
          sync.pendingPage = null;
          sync.identity = null;
          return;
        }
        if (response.status !== 200) return;
        if (sync.pendingPage === page) sync.pendingPage = null;
      }
    } catch {
      // Retry the latest page on the next healthy poll, without affecting link health.
    } finally {
      sync.busy = false;
    }
  }

  setHandbookPage(p: number): void {
    this.handbookPage = Math.min(Math.max(1, p), Math.max(1, this.handbookPageCount));
    this.notify();
  }

  setNightMode(mode: NightMode): void {
    this.night = mode;
    if (!this.showDemoMode) void setPref('localdm.nightMode', mode);
    this.notify();
  }

  setThemePref(pref: ThemeModePref): void {
    this.themePref = pref;
    if (!this.showDemoMode) void setPref('localdm.themePref', pref);
    this.notify();
  }

  setGlassStyle(style: GlassStylePref): void {
    this.glassStyle = style;
    if (!this.showDemoMode) void setPref('localdm.glassStyle', style);
    this.notify();
  }

  setReadingLayout(layout: 'orig' | 'fit' | 'spread' | 'one'): void {
    this.readingLayout = layout;
    if (!this.showDemoMode) void setPref('localdm.readingLayout', layout);
    this.notify();
  }

  setPaperTone(tone: 'orig' | 'eye' | 'soft' | 'dark' | 'night'): void {
    const normalized = tone === 'dark' ? 'night' : tone;
    this.paperTone = normalized;
    this.paperToneExplicit = true;
    if (!this.showDemoMode) {
      void setPref('localdm.paperTone', normalized);
      void setPref('localdm.paperToneV3', '1');
    }
    this.notify();
  }

  setFlipMode(mode: 'slide' | 'tap'): void {
    this.flipMode = mode;
    this.tapToFlip = mode === 'tap';
    if (!this.showDemoMode) {
      void setPref('localdm.flipMode', mode);
      void setPref('localdm.tapToFlip', String(this.tapToFlip));
    }
    this.notify();
  }

  setTrimMargins(enabled: boolean): void {
    this.trimMargins = enabled;
    if (!this.showDemoMode) void setPref('localdm.trimMargins', String(enabled));
    this.notify();
  }

  setTurnMode(mode: 'book' | 'swap'): void {
    this.turnMode = mode;
    if (!this.showDemoMode) void setPref('localdm.turnMode', mode);
    this.notify();
  }

  setTapToFlip(enabled: boolean): void {
    this.tapToFlip = enabled;
    this.flipMode = enabled ? 'tap' : 'slide';
    if (!this.showDemoMode) {
      void setPref('localdm.tapToFlip', String(enabled));
      void setPref('localdm.flipMode', this.flipMode);
    }
    this.notify();
  }

  setMotionEnabled(enabled: boolean): void {
    this.motionEnabled = enabled;
    setUserMotionEnabled(enabled);
    if (!this.showDemoMode) void setPref('localdm.motionEnabled', String(enabled));
    this.notify();
  }

  /**
   * 恢复默认（清空所有本地记忆）：
   * 1. 解绑并清空所有读本批注/笔迹/书签/草稿/个人白板/个人时间线/共享白板/剪贴板；
   * 2. 清空所有 AsyncStorage 与内存回退键值、离线缓存、生成 PDF、壁纸、错误日志；
   * 3. 同步重置全部阅读偏好、翻卡状态、页面位置与临时 UI 状态。
   */
  async factoryResetLocalMemory(): Promise<void> {
    // 0. 先让电脑放开本机占着的角色，再清本地；失败（离线）时只清本地并提示。
    let released = true;
    if (this.catalog.mine) {
      try {
        released = (await this.api?.post('/tablet/release'))?.status === 200;
      } catch {
        released = false;
      }
      if (released) {
        // 与 release() 相同的本地收尾，但要等电脑确认，才能决定提示语。
        this.talkReads.replace();
        this.catalog.claimedRoles.delete(this.catalog.mine);
        this.catalog = { ...this.catalog, mine: null };
        this.clearSeatState();
      }
    }

    // 1. Unbind active stores first so no debounced writes fire after storage wipe.
    await Promise.all([
      this.readerNotes.bind(null, null, null, null),
      this.personalBoard.bind(null, null, null),
      this.personalTimeline.bind(null, null, null),
      this.sharedBoard.bind(null, null, null),
    ]);
    this.appClipboard.clear();
    this.sharedBoardQueue.clear();
    this.resetScratchpad();

    // 2. Wipe all caches, wallpaper, generated PDFs, error logs, then clear all persisted prefs last.
    await Promise.allSettled([
      this.clearReaderCache(),
      clearGeneratedRolePdf(),
      clearErrorLog(),
      runFactoryResetHooks(),
    ]);
    await clearAllPrefs();

    // 3. Synchronously reset all in-memory preferences, card views, bookmarks, and UI state.
    resetClueBookmarkCache();
    this.night = 'dim';
    this.themePref = 'dark';
    this.glassStyle = 'regular';
    this.readingLayout = 'orig';
    this.paperTone = 'orig';
    this.paperToneExplicit = false;
    this.flipMode = 'slide';
    this.trimMargins = true;
    this.turnMode = 'book';
    this.tapToFlip = false;
    this.motionEnabled = true;
    setUserMotionEnabled(true);
    this.fingerWriting = false;
    this.personalBoardOpen = false;
    this.readerPenOpen = false;
    this.readerJumpOpen = false;
    this.immersive = false;
    this.fullscreenReaderPage = null;
    this.fullscreenCardId = null;
    this.cardViewerOpen = false;
    this.handbookPage = 1;
    this.cardViews.clear();
    this.pendingToast = released
      ? '已恢复默认并清空所有本地记忆'
      : '已清空本地记忆；电脑没放开角色，请联网后在电脑上释放';

    // 4. Re-bind clean empty stores if currently in an active session or demo.
    if (this.stage === 'inGame' || this.stage === 'downloading' || this.showDemoMode) {
      await this.bindReaderNotes();
    }

    this.notify();
  }

  toggleImmersive(value?: boolean): void {
    const next = value ?? !this.immersive;
    if (next !== this.immersive && this.pencilToolPickerVisible) {
      void PencilKitBridge.setToolPickerVisible(!next);
    }
    this.immersive = next;
    this.notify();
  }

  setReaderJumpOpen(open: boolean): void {
    if (this.readerJumpOpen === open) return;
    this.readerJumpOpen = open;
    this.notify();
  }

  setReaderPenOpen(open: boolean): void {
    if (this.readerPenOpen === open) return;
    friction.mode('pen', open);
    this.readerPenOpen = open;
    this.notify();
  }

  // A cached book is not authority to unseal. Match the live catalog and the book snapshot.
  private roundAccess(): { identity: ReadingProgressIdentity; binding: string; ends: Map<string, number> } | null {
    if (!this.api || !this.online || (this.stage !== 'inGame' && this.stage !== 'downloading') || !this.myRoleId) return null;
    const map = this.confirmedReaderBook?.roundUnseal;
    if (!isRecord(map) || typeof map.binding !== 'string' || !map.binding ||
        !Array.isArray(map.rounds) || !map.rounds.length || map.rounds.length > 2) return null;
    const identity = parseReadingProgressIdentity(map.identity);
    const claim = this.catalog.taskIdentity;
    if (!identity || !claim || identity.roleId !== this.myRoleId || identity.roleId !== claim.roleId ||
        !identity.sessionId || identity.sessionId !== this._sessionId || identity.sessionId !== claim.sessionId ||
        identity.generation !== this._generation || identity.generation !== claim.generation ||
        identity.claimEpoch !== claim.claimEpoch || identity.transitionEpoch !== claim.transitionEpoch ||
        identity.instanceId !== claim.instanceId) return null;

    const ends = new Map<string, number>();
    let last = 0;
    for (const row of map.rounds) {
      if (!isRecord(row) || typeof row.roundId !== 'string' || row.roundId !== (ends.size === 0 ? 'round-1' : 'round-2') ||
          typeof row.endPage !== 'number' || !Number.isSafeInteger(row.endPage) ||
          row.endPage <= last || row.endPage > this.rolePageCount) return null;
      last = row.endPage;
      ends.set(row.roundId, last);
    }
    return { identity, binding: map.binding, ends };
  }

  get availableBookRounds(): string[] {
    const access = this.roundAccess();
    return access ? [...access.ends].filter(([, end]) => end > this.openedPages).map(([id]) => id) : [];
  }

  /** 当前角色本受停读点约束的最大可拆封物理页码。 */
  get allowedMaxPhysicalPage(): number {
    const total = this.rolePageCount;
    const plan = this.readingStages;
    if (!plan || plan.stages.length <= 1) return total;
    const bound = Math.max(1, plan.allowedMaxPage);
    return total > 0 ? Math.min(total, bound) : bound;
  }

  /** 当前阶段的停读点信息与一键拆封目标（正文页码已扣除封面偏移）。 */
  get currentStageUnsealInfo(): {
    stageIndex: number;
    stageId: string;
    label: string;
    startPage: number;
    endPage: number;
    displayEndPage: number;
    allowedMaxPage: number;
    completed: boolean;
    hasNextStage: boolean;
    stopEvidence: string | null;
  } | null {
    const plan = this.readingStages;
    if (!plan || plan.stages.length === 0) return null;
    const idx = Math.max(1, Math.min(plan.stages.length, plan.allowedStageIndex));
    const stage = plan.stages[idx - 1];
    if (!stage) return null;
    const allowedMaxPage = this.allowedMaxPhysicalPage > 0
      ? Math.min(stage.endPage, this.allowedMaxPhysicalPage)
      : stage.endPage;
    const offset = this.book?.coverPageOffset === 1 && this.rolePageCount > 1 ? 1 : 0;
    const displayEndPage = Math.max(1, allowedMaxPage - offset);
    return {
      stageIndex: stage.stageIndex,
      stageId: stage.stageId,
      label: stage.label,
      startPage: stage.startPage,
      endPage: stage.endPage,
      displayEndPage,
      allowedMaxPage,
      completed: this.openedPages >= allowedMaxPage,
      hasNextStage: idx < plan.stages.length,
      stopEvidence: stage.stopEvidence ?? null,
    };
  }

  /**
   * 一键批量拆封当前阶段（至本阶段停读边界页）。
   * 严禁越过停读边界：越界请求直接拒绝，绝不污染本地 openedPages。
   */
  async openCurrentStage(
    targetPhysicalPage?: number,
  ): Promise<{ ok: boolean; boundaryExceeded?: boolean; openedPages: number }> {
    const info = this.currentStageUnsealInfo;
    if (!info) return { ok: false, openedPages: this.openedPages };
    const requested = targetPhysicalPage !== undefined ? Math.trunc(targetPhysicalPage) : info.allowedMaxPage;
    if (requested > info.allowedMaxPage) {
      return { ok: false, boundaryExceeded: true, openedPages: this.openedPages };
    }
    if (info.completed || requested <= this.openedPages) {
      return { ok: true, openedPages: this.openedPages };
    }
    const client = this.api;
    if (client && !this.online) {
      return { ok: false, openedPages: this.openedPages };
    }
    const task = captureTaskIdentity(this);
    if (client && task) {
      try {
        const response = await client.post('/tablet/role/open-stage', { targetPage: requested });
        let body: Record<string, unknown> | null = null;
        try {
          const parsed: unknown = JSON.parse(await response.text());
          if (isRecord(parsed)) body = parsed;
        } catch {
          body = null;
        }
        if (!isTaskIdentityCurrent(this, task)) {
          return { ok: false, openedPages: this.openedPages };
        }
        if (response.status === 409) {
          const code = typeof body?.code === 'string' ? body.code : '';
          return {
            ok: false,
            boundaryExceeded: code === 'STOP_POINT_BOUNDARY_EXCEEDED',
            openedPages: this.openedPages,
          };
        }
        if (
          response.status !== 200 ||
          !body ||
          body.opened !== true ||
          typeof body.openedPages !== 'number' ||
          !Number.isSafeInteger(body.openedPages) ||
          body.openedPages > info.allowedMaxPage
        ) {
          return { ok: false, openedPages: this.openedPages };
        }
        this.openedPages = Math.max(this.openedPages, body.openedPages);
        this.notify();
        void this.refreshBookAfterOpen(task);
        return { ok: true, openedPages: this.openedPages };
      } catch {
        return { ok: false, openedPages: this.openedPages };
      }
    }
    this.openedPages = Math.min(requested, info.allowedMaxPage);
    this.notify();
    return { ok: true, openedPages: this.openedPages };
  }

  async openRound(roundId: string): Promise<boolean> {
    const task = captureTaskIdentity(this);
    const access = this.roundAccess();
    const target = access?.ends.get(roundId);
    if (!task || !access || !target || target <= this.openedPages) return false;
    try {
      const response = await task.api.post('/tablet/role/open-round/' + roundId, { identity: access.identity, binding: access.binding });
      if (response.status !== 200) return false;
      const receipt: unknown = JSON.parse(await response.text());
      const current = this.roundAccess();
      if (!isTaskIdentityCurrent(this, task) || current?.ends.get(roundId) !== target ||
          current.binding !== access.binding || current.identity.claimEpoch !== access.identity.claimEpoch ||
          current.identity.instanceId !== access.identity.instanceId ||
          current.identity.transitionEpoch !== access.identity.transitionEpoch ||
          !isRecord(receipt) || receipt.opened !== true || typeof receipt.openedPages !== 'number' ||
          !Number.isSafeInteger(receipt.openedPages) || receipt.openedPages < target ||
          receipt.openedPages > this.rolePageCount) return false;
      this.openedPages = Math.max(this.openedPages, receipt.openedPages);
      this.notify();
      void this.refreshBookAfterOpen(task);
      return true;
    } catch {
      return false;
    }
  }

  // 输入为正文序号；请求与确认仍以原件物理页码核对，一次长按只发一次。
  openPage(bodyPage: number, onConfirmed?: () => void, onRejected?: () => void): boolean {
    const client = this.api;
    if (client && !this.online) return false;
    const paging = readerPaging(this);
    if (bodyPage !== paging.opened + 1 || (this.rolePageCount > 0 && bodyPage > paging.count)) return false;
    const p = paging.sourcePage(bodyPage);
    // 随时可拆（12-19）：不按本地缓存的停读点拦，电脑端为准。
    const identity = captureTaskIdentity(this);
    if (client && identity) {
      const observeOpen = friction.request('unseal', Date.now(), p);
      client
        .post(`/tablet/role/open/${p}`)
        .then(async (response) => {
          let confirmedPages: number | null = null;
          try {
            const result: unknown = JSON.parse(await response.text());
            if (
              typeof result === 'object' && result !== null &&
              'opened' in result && 'openedPages' in result &&
              ((response.status === 200 && result.opened === true) ||
               (response.status === 409 && result.opened === false)) &&
              typeof result.openedPages === 'number' &&
              Number.isSafeInteger(result.openedPages) &&
              result.openedPages >= 0 &&
              (this.rolePageCount <= 0 || result.openedPages <= this.rolePageCount)
            ) {
              confirmedPages = result.openedPages;
            }
          } catch {
            // Malformed responses cannot authorize a page.
          }
          if (!isTaskIdentityCurrent(this, identity)) return;
          // 丢失成功响应后，409 中的权威进度证明该页已经拆封。
          // 不把跳页冲突当成功，也不让晚到的旧进度回退本地已确认的页。
          observeOpen(response.status === 409 && confirmedPages !== null && confirmedPages >= p ? 200 : response.status);
          if (confirmedPages === null || confirmedPages < p ||
              (response.status === 200 && confirmedPages !== p)) {
            onRejected?.();
            return;
          }

          this.openedPages = Math.max(this.openedPages, confirmedPages);
          this.notify();
          onConfirmed?.();
          void this.refreshBookAfterOpen(identity);
        })
        .catch(() => {
          if (isTaskIdentityCurrent(this, identity)) onRejected?.();
        });
    } else {
      this.openedPages = p;
      this.notify();
      onConfirmed?.();
    }
    return true;
  }

  private async refreshBookAfterOpen(
    identity: NonNullable<ReturnType<typeof captureTaskIdentity>>,
  ): Promise<void> {
    const api = identity.api;
    try {
      const j = await api.json<Record<string, unknown>>('/tablet/role/book');
      if (!j || !isTaskIdentityCurrent(this, identity) || j.roleId !== this.myRoleId ||
          (typeof j.openedPages === 'number' && j.openedPages < this.openedPages)) return;
      this.book = parseRoleBook(j);
      this.readingStages = parseRoleReadingStagePlan(j.readingStages);
      this.confirmedReaderBook = j;
      await this.syncReaderCache(api, false);
      if (api !== this.api) return;
      if (this.stage === 'inGame' || this.stage === 'downloading') {
        if (!this.downloadDisabled && !this.readerCache.complete) {
          void this.prepareReaderCache();
        }
      }
      this.notify();
    } catch {
      // ignore
    }
  }

  addHostMessage(text: string): void {
    this.messages = [
      ...this.messages,
      {
        sequence: this.messages.length + 1,
        author: 'Host',
        kind: 'HostReply',
        text,
        createdAt: new Date(),
      },
    ];
    if (this.section !== 'talk') this.unreadTalk += 1;
    this.notify();
  }

  setOnline(value: boolean): void {
    if (value) {
      const wasOffline = this._connectionHealth !== 'online';
      this._connectionHealth = 'online';
      this.consecutiveControlFailures = 0;
      this.reconnectAttempt = 0;
      this.clearRetryTimer();
      if (wasOffline && this.api && (this.stage === 'inGame' || this.stage === 'downloading')) {
        void this.sharedBoard.syncFromServer().then(() => this.sharedBoard.flushPendingOps());
      }
    } else {
      if (this._connectionHealth !== 'offline') {
        this._connectionHealth = 'offline';
        this.disconnectCount += 1;
      }
      this.reconnectAttempt = 1;
      this.readerCache.cancel();
      sharedImageLoadScheduler.cancelScope('cache-prepare');
    }
    this.notify();
  }

  cardView(cardId: string): CardViewState {
    return this.cardViews.get(cardId) ?? { seen: false, showBack: false, version: 0 };
  }

  private cardFlipPersistEpoch = 0;
  private cardFlipWriteQueue: Promise<void> = Promise.resolve();

  private cardFlipPrefKey(sessionId: string): string {
    return `localdm.cardFlip.${sessionId}`;
  }

  private persistCardFlipsForCurrentSession(): void {
    const sessionId = this._sessionId;
    if (!sessionId || this.showDemoMode) return;
    const flippedIds: string[] = [];
    for (const [id, view] of this.cardViews.entries()) {
      if (view.showBack) flippedIds.push(id);
    }
    flippedIds.sort();
    const key = this.cardFlipPrefKey(sessionId);
    const epoch = this.cardFlipPersistEpoch;
    this.cardFlipWriteQueue = this.cardFlipWriteQueue
      .catch(() => {})
      .then(async () => {
        if (epoch !== this.cardFlipPersistEpoch || this._sessionId !== sessionId) return;
        if (flippedIds.length === 0) {
          await removePref(key);
        } else {
          await setPref(key, JSON.stringify(flippedIds));
        }
      });
  }

  private clearPersistedCardFlips(sessionId: string | null): void {
    if (!sessionId || this.showDemoMode) return;
    const key = this.cardFlipPrefKey(sessionId);
    this.cardFlipWriteQueue = this.cardFlipWriteQueue
      .catch(() => {})
      .then(async () => {
        await removePref(key);
      });
  }

  private async loadCardFlipsForSession(sessionId: string): Promise<void> {
    if (!sessionId || this.showDemoMode) return;
    const epoch = this.cardFlipPersistEpoch;
    await this.cardFlipWriteQueue.catch(() => {});
    if (epoch !== this.cardFlipPersistEpoch || this._sessionId !== sessionId) return;
    try {
      const raw = await getPref(this.cardFlipPrefKey(sessionId));
      if (epoch !== this.cardFlipPersistEpoch || this._sessionId !== sessionId || !raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      let changed = false;
      for (const id of parsed) {
        if (typeof id !== 'string' || id.length === 0) continue;
        const prev = this.cardViews.get(id);
        if (!prev) {
          this.cardViews.set(id, { seen: false, showBack: true, version: 0 });
          changed = true;
        } else if (!prev.showBack) {
          this.cardViews.set(id, { ...prev, showBack: true });
          changed = true;
        }
      }
      if (changed) this.notify();
    } catch {
      // 忽略损坏的本地翻面缓存
    }
  }

  private resetCardViews(): void {
    this.cardViewEpoch += 1;
    this.cardFlipPersistEpoch += 1;
    this.cardViews.clear();
    this.lastServerCardViews.clear();
    this.cardViewLocalSeq.clear();
    this.queuedCardViewIntents.clear();
    this.inFlightCardViewWorkers.clear();
    this.inspections = undefined;
    this.cardInspectionRevision++;
    this.pendingFocusCardId = null;
  }

  private inspectionQueue(): CardInspectionQueue | undefined {
    const api = this.api;
    const task = this.catalog.taskIdentity;
    const roleId = this.myRoleId;
    if (!api || this.showDemoMode || !roleId || !task || task.roleId !== roleId ||
        !task.sessionId || task.sessionId !== this._sessionId || task.generation !== this._generation) return;
    const scope = { sessionId: task.sessionId, generation: task.generation, roleId, claimEpoch: task.claimEpoch };
    if (!this.inspections?.belongsTo(api) || this.inspections.key !== inspectionKey(api, scope)) {
      const queue: CardInspectionQueue = new CardInspectionQueue(api, scope,
        () => this.inspections === queue && api === this.api && !this.showDemoMode &&
          this.myRoleId === roleId && this._sessionId === scope.sessionId && this._generation === scope.generation &&
          this.catalog.taskIdentity?.roleId === roleId && this.catalog.taskIdentity?.claimEpoch === scope.claimEpoch,
        () => { this.cardInspectionRevision++; this.notify(); });
      this.inspections = queue;
    }
    return this.inspections;
  }

  hasInspectedCard(cardId: string): boolean {
    return this.inspections?.has(cardId) === true ||
      (this.catalog.mine === this.myRoleId && !!this.myRoleId &&
        this.catalog.cards.some(c => c.cardId === cardId && c.inspected === true));
  }

  async inspectCard(cardId: string, source: CardInspectSource): Promise<void> {
    const id = cardId.trim();
    if (!id || this.catalog.cards.some(c => c.cardId === id && c.inspected === true)) return;
    await this.inspectionQueue()?.enqueue(id, source);
  }

  private isCardViewBusy(cardId: string): boolean {
    return this.inFlightCardViewWorkers.has(cardId) || this.queuedCardViewIntents.has(cardId);
  }

  private mergeCardViews(incoming: Record<string, CardViewState>, authoritative: boolean): boolean {
    if (!authoritative) return false;
    let changed = false;
    for (const [key, value] of Object.entries(incoming)) {
      this.lastServerCardViews.set(key, value);
      if (this.isCardViewBusy(key)) continue;
      const prev = this.cardViews.get(key);
      const nextShowBack = prev?.showBack ?? false;
      if (!prev || prev.seen !== value.seen || prev.showBack !== nextShowBack || prev.version !== value.version) {
        this.cardViews.set(key, {
          seen: value.seen,
          showBack: nextShowBack,
          version: value.version,
        });
        changed = true;
      }
    }
    for (const existingId of Array.from(this.lastServerCardViews.keys())) {
      if (!(existingId in incoming)) {
        this.lastServerCardViews.delete(existingId);
      }
    }
    for (const existingId of Array.from(this.cardViews.keys())) {
      if (!(existingId in incoming) && !this.isCardViewBusy(existingId)) {
        const local = this.cardViews.get(existingId);
        if (local?.showBack) {
          if (local.seen !== false || local.version !== 0) {
            this.cardViews.set(existingId, { seen: false, showBack: true, version: 0 });
            changed = true;
          }
        } else {
          this.cardViews.delete(existingId);
          changed = true;
        }
      }
    }
    return changed;
  }

  async recordCardView(
    cardId: string,
    opts: { seen?: boolean; showBack?: boolean },
  ): Promise<void> {
    const card = this.catalog.cards.find((c) => c.cardId === cardId);
    if (!card || !card.isAvailable) return;
    const prev = this.cardView(cardId);
    const next: CardViewState = {
      seen: opts.seen ?? prev.seen,
      showBack: opts.showBack ?? prev.showBack,
      version: prev.version,
    };
    if (next.seen === prev.seen && next.showBack === prev.showBack) return;

    this.cardViews.set(cardId, next);
    if (next.showBack !== prev.showBack) {
      this.persistCardFlipsForCurrentSession();
    }
    if (next.seen !== prev.seen) {
      this.cardViewLocalSeq.set(cardId, (this.cardViewLocalSeq.get(cardId) ?? 0) + 1);
    }
    this.notify();

    if (opts.seen === undefined || opts.seen === prev.seen) return;
    const api = this.api;
    if (!api) return;

    this.queuedCardViewIntents.set(cardId, { seen: opts.seen });
    const worker = this.ensureCardViewWorker(api, cardId);
    if (worker) {
      await worker;
    }
  }

  toggleCardSeen(cardId: string): Promise<void> {
    return this.recordCardView(cardId, { seen: !this.cardView(cardId).seen });
  }

  private ensureCardViewWorker(api: TabletApi, cardId: string): Promise<void> | null {
    if (!this.queuedCardViewIntents.has(cardId)) return null;
    if (!this._sessionId || this._generation === null) return null;
    const existing = this.inFlightCardViewWorkers.get(cardId);
    if (existing) return existing;
    let workerRef: Promise<void>;
    workerRef = this.drainCardViewQueue(api, cardId, () => workerRef);
    this.inFlightCardViewWorkers.set(cardId, workerRef);
    return workerRef;
  }

  private async flushQueuedCardViews(api: TabletApi): Promise<void> {
    if (this.queuedCardViewIntents.size === 0 || (this.stage !== 'inGame' && this.stage !== 'downloading')) return;
    const workers: Promise<void>[] = [];
    for (const cardId of Array.from(this.queuedCardViewIntents.keys())) {
      const w = this.ensureCardViewWorker(api, cardId);
      if (w) workers.push(w);
    }
    if (workers.length > 0) {
      await Promise.all(workers);
    }
  }

  private async drainCardViewQueue(
    api: TabletApi,
    cardId: string,
    getSelf: () => Promise<void>,
  ): Promise<void> {
    const epoch = this.cardViewEpoch;
    const generation = this._generation;
    const sessionId = this._sessionId;
    if (!sessionId || generation === null) {
      if (this.inFlightCardViewWorkers.get(cardId) === getSelf()) {
        this.inFlightCardViewWorkers.delete(cardId);
      }
      return;
    }

    const restorePending = (intent: CardViewIntent, dispatchedSeq: number) => {
      if (
        this.cardViewEpoch !== epoch ||
        this._generation !== generation ||
        this._sessionId !== sessionId
      ) {
        return;
      }
      if ((this.cardViewLocalSeq.get(cardId) ?? 0) !== dispatchedSeq) return;
      if (!this.queuedCardViewIntents.has(cardId)) {
        this.queuedCardViewIntents.set(cardId, intent);
      }
    };

    try {
      while (true) {
        const intent = this.queuedCardViewIntents.get(cardId);
        if (!intent) break;
        this.queuedCardViewIntents.delete(cardId);
        if (
          api !== this.api ||
          this.cardViewEpoch !== epoch ||
          this._generation !== generation ||
          this._sessionId !== sessionId
        ) {
          break;
        }

        const dispatchedSeq = this.cardViewLocalSeq.get(cardId) ?? 0;
        let expectedVersion = this.lastServerCardViews.get(cardId)?.version ?? 0;

        for (let attempt = 0; attempt < 2; attempt++) {
          let response;
          try {
            response = await api.post(`/tablet/cards/${encodeURIComponent(cardId)}/view`, {
              seen: intent.seen,
              expectedVersion,
              sessionId,
              generation,
            });
          } catch {
            restorePending(intent, dispatchedSeq);
            return;
          }

          if (
            api !== this.api ||
            this.cardViewEpoch !== epoch ||
            this._generation !== generation ||
            this._sessionId !== sessionId
          ) {
            restorePending(intent, dispatchedSeq);
            return;
          }

          if (response.status === 200) {
            let okBody: Record<string, unknown> | null = null;
            try {
              const decoded = JSON.parse(await response.text());
              if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
                okBody = decoded as Record<string, unknown>;
              }
            } catch {
              // ignore
            }
            if (!okBody) {
              await this.syncAuthoritativeCardViews(api, epoch, generation, sessionId);
              break;
            }
            const serverState: CardViewState = {
              seen: okBody.seen === true,
              showBack: okBody.showBack === true,
              version: typeof okBody.version === 'number' ? Math.trunc(okBody.version) : 0,
            };
            this.lastServerCardViews.set(cardId, serverState);
            const stillLatest =
              (this.cardViewLocalSeq.get(cardId) ?? 0) === dispatchedSeq &&
              !this.queuedCardViewIntents.has(cardId);
            if (stillLatest) {
              this.cardViews.set(cardId, {
                seen: serverState.seen,
                showBack: this.cardViews.get(cardId)?.showBack ?? false,
                version: serverState.version,
              });
              this.notify();
            } else {
              const cur = this.cardViews.get(cardId);
              if (cur && serverState.version > cur.version) {
                this.cardViews.set(cardId, {
                  seen: cur.seen,
                  showBack: cur.showBack,
                  version: serverState.version,
                });
              }
            }
            break;
          }

          let errBody: Record<string, unknown> | null = null;
          try {
            const decoded = JSON.parse(await response.text());
            if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
              errBody = decoded as Record<string, unknown>;
            }
          } catch {
            // ignore
          }

          if (
            attempt === 0 &&
            response.status === 409 &&
            errBody?.reason === 'VersionConflict' &&
            errBody?.current &&
            typeof errBody.current === 'object'
          ) {
            const curRaw = errBody.current as Record<string, unknown>;
            const serverCur: CardViewState = {
              seen: curRaw.seen === true,
              showBack: curRaw.showBack === true,
              version: typeof curRaw.version === 'number' ? Math.trunc(curRaw.version) : 0,
            };
            this.lastServerCardViews.set(cardId, serverCur);
            if (serverCur.seen === intent.seen) {
              if (
                (this.cardViewLocalSeq.get(cardId) ?? 0) === dispatchedSeq &&
                !this.queuedCardViewIntents.has(cardId)
              ) {
                this.cardViews.set(cardId, {
                  seen: serverCur.seen,
                  showBack: this.cardViews.get(cardId)?.showBack ?? false,
                  version: serverCur.version,
                });
                this.notify();
              }
              break;
            }
            expectedVersion = serverCur.version;
            continue;
          }

          if (
            (this.cardViewLocalSeq.get(cardId) ?? 0) === dispatchedSeq &&
            !this.queuedCardViewIntents.has(cardId)
          ) {
            const rollback = this.lastServerCardViews.get(cardId);
            if (rollback) {
              this.cardViews.set(cardId, {
                seen: rollback.seen,
                showBack: this.cardViews.get(cardId)?.showBack ?? false,
                version: rollback.version,
              });
            } else {
              this.cardViews.delete(cardId);
            }
            this.notify();
          }
          await this.syncAuthoritativeCardViews(api, epoch, generation, sessionId);
          break;
        }
      }
    } finally {
      if (this.inFlightCardViewWorkers.get(cardId) === getSelf()) {
        this.inFlightCardViewWorkers.delete(cardId);
      }
    }
  }

  private async syncAuthoritativeCardViews(
    api: TabletApi,
    epoch: number,
    generation: number,
    sessionId: string,
  ): Promise<void> {
    try {
      const pub = await api.json<Record<string, unknown>>(`/tablet/public?after=${this.nextSequence}`);
      if (
        !pub ||
        api !== this.api ||
        this.cardViewEpoch !== epoch ||
        this._generation !== generation ||
        this._sessionId !== sessionId
      ) {
        return;
      }
      this.mergeCardViews(
        parseCardViews(pub.cardViews),
        Boolean(pub.cardViews && typeof pub.cardViews === 'object'),
      );
      this.notify();
    } catch {
      // ignore
    }
  }

  private readerPagePath(p: number, kind: 'role' | 'handbook' | 'truth'): string {
    return `/tablet/${kind}/source/${p}`;
  }

  pageCached(p: number, kind: 'role' | 'handbook' | 'truth' = 'role'): boolean {
    return this.readerCache.has(this.readerPagePath(p, kind));
  }

  pageAvailable(p: number, kind: 'role' | 'handbook' | 'truth' = 'role'): boolean {
    if (kind === 'role' && this.readerManifest && !this.readerCachePaths.has(this.readerPagePath(p, kind))) return false;
    return p > 0 && !this._readerAuthorizationPending && (this.api === null || this.online || this.pageCached(p, kind));
  }

  private resetReaderAuthorization(forget: boolean): void {
    ++this.readerCacheEpoch;
    this.readerCache.invalidate();
    this.readerCacheIdentity = null;
    this.readerCacheRevision = null;
    this.readerManifest = null;
    this.readerManifestKey = null;
    this.readerCardVersions = null;
    this.readerCardHashes.clear();
    this.checkingReaderCache = false;
    this.readerCachePaths = new Set();
    this.confirmedReaderBook = null;
    this.confirmedReaderCatalog = null;
    this.readerSnapshotRestored = false;
    this.downloadPreferenceIdentity = null;
    this.downloadSkipped = false;
    this.downloadDisabled = false;
    this.downloadTotalBytes = 0;
    this.downloadPathSizes.clear();
    this.downloadSpaceShortage = null;
    this.downloadFailed = false;
    const current = this.api;
    if (forget && current) {
      void this.readerCache.forgetSnapshot(current.base, current.device).catch(() => {});
    }
  }

  private async syncReaderOwner(catalog: Record<string, unknown>): Promise<void> {
    const key = 'localdm.reader.owner.v1';
    const raw = await getPref(key);
    let prior: { story: string; session: string } | null = null;
    try { if (raw) prior = JSON.parse(raw); } catch { /* 损坏的记录不触发删除 */ }
    const session = typeof catalog.sessionId === 'string' ? catalog.sessionId : '';
    const id = typeof catalog.storyId === 'string' ? catalog.storyId : '';
    const story = id ? 'id:' + id : catalog.readerManifestSupported === true
      ? '' : 'title:' + String(catalog.storyTitle || '');
    const ready = catalog.storyState === 'Ready' && !!(id || catalog.storyTitle);
    const ended = !!prior?.session && prior.session === catalog.endedSessionId;
    // 新旧协议之间不能仅因标识格式不同就删文件。
    const changed = ready && !!story && typeof prior?.story === 'string' && prior.story.startsWith(id ? 'id:' : 'title:') && prior.story !== story;
    if (ended || changed) {
      await this.forgetDownloadedScripts();
      await setPref(key, '');
    }
    if (ready && (!prior || ended || changed || prior.story !== story || (session && prior.session !== session))) {
      await setPref(key, JSON.stringify({ story, session: session || (changed || ended ? '' : prior?.session ?? '') }));
    }
  }

  /**
   * 只在两种情况调用：管理员结束本局；换成另一本剧本。
   *
   * 中途退出、断线、重开 App、电脑重启后暂时没有剧本，都不删。
   */
  private async forgetDownloadedScripts(): Promise<void> {
    ++this.readerCacheEpoch;
    this.readerCacheIdentity = null;
    this.readerCacheRevision = null;
    this.downloadTotalBytes = 0;
    this.downloadPathSizes.clear();
    this.downloadSpaceShortage = null;
    this.downloadFailed = false;
    this.downloadStartedAt = 0;
    this.downloadSkipped = false;
    this.downloadPreferenceIdentity = null;
    this.readerManifest = null;
    this.readerManifestKey = null;
    this.readerCachePaths = new Set();
    this.readerCardVersions = null;
    this.readerCardHashes.clear();
    await this.readerCache.clear();
    await clearGeneratedRolePdf();
    this.notify();
  }

  private readerScope(
    client: TabletApi,
    cat: Catalog,
    roleBook: Record<string, unknown>,
  ): ReaderCacheScope | null {
    const session = cat.sessionId;
    const role = typeof roleBook.roleId === 'string' ? roleBook.roleId : null;
    if (
      cat.storyState !== 'Ready' ||
      !session ||
      !role ||
      cat.storyTitle !== roleBook.storyTitle ||
      (cat.mine == null ? !cat.claimedRoles.has(role) : cat.mine !== role)
    ) {
      return null;
    }
    return new ReaderCacheScope({
      server: client.base,
      device: client.device,
      pkg: cat.storyTitle,
      session,
      role,
      generation: cat.generation,
    });
  }

  private authorizedReaderPaths(cat: Catalog, roleBook: Record<string, unknown>): Set<string> {
    const source = Math.min(100000, Math.max(0, Number(roleBook.sourcePageCount ?? 0)));
    const opened = source;
    const handbook = Math.min(
      100000,
      Math.max(0, Number(roleBook.publicHandbookPageCount ?? roleBook.handbookPageCount ?? 0)),
    );
    const review =
      roleBook.truthUnlocked === true
        ? Math.min(100000, Math.max(0, Number(roleBook.truthPageCount ?? 0)))
        : 0;
    const paths = new Set<string>();
    for (let i = 1; i <= opened; i++) paths.add(`/tablet/role/source/${i}`);
    for (let i = 1; i <= handbook; i++) paths.add(`/tablet/handbook/source/${i}`);
    for (let i = 1; i <= review; i++) paths.add(`/tablet/truth/source/${i}`);
    for (const card of cat.cards) {
      if (!card.isAvailable) continue;
      paths.add(`/tablet/cards/${encodeURIComponent(card.cardId)}/front`);
      if (card.hasBack) {
        paths.add(`/tablet/cards/${encodeURIComponent(card.cardId)}/back`);
      }
    }
    return paths;
  }

  private cardVersions(cat: Catalog): string {
    const cards = cat.cards
      .filter((c) => c.isAvailable)
      .slice()
      .sort((a, b) => a.cardId.localeCompare(b.cardId));
    return JSON.stringify(cards.map((c) => [c.cardId, c.frontHash ?? null, c.backHash ?? null, c.hasBack]));
  }

  private cardHashMap(cat: Catalog): Map<string, string> {
    const map = new Map<string, string>();
    for (const c of cat.cards) {
      if (!c.isAvailable) continue;
      map.set(`/tablet/cards/${encodeURIComponent(c.cardId)}/front`, c.frontHash ?? '');
      if (c.hasBack) {
        map.set(`/tablet/cards/${encodeURIComponent(c.cardId)}/back`, c.backHash ?? '');
      }
    }
    return map;
  }

  private async syncReaderCache(client: TabletApi, forceRefresh: boolean): Promise<void> {
    const roleBook = this.confirmedReaderBook;
    const catJson = this.confirmedReaderCatalog;
    if (!roleBook || !catJson || this.api !== client || (this.stage !== 'inGame' && this.stage !== 'downloading')) return;
    const cat = parseCatalog(catJson);
    const authority = this.readerScope(client, cat, roleBook);
    if (
      !authority ||
      authority.role !== this.myRoleId ||
      authority.session !== this._sessionId ||
      authority.generation !== this._generation
    ) {
      this.resetReaderAuthorization(true);
      return;
    }
    if (this.downloadPreferenceIdentity !== authority.authorityIdentity) {
      const disabled = await getPref(`localdm.downloadDisabled.${authority.authorityIdentity}`);
      if (this.api !== client || (this.stage !== 'inGame' && this.stage !== 'downloading')) return;
      this.downloadPreferenceIdentity = authority.authorityIdentity;
      this.downloadDisabled = disabled === 'true';
      if (this.downloadDisabled) this.downloadSkipped = true;
    }
    // 新电脑：先取清单。清单是「这台平板该有哪些文件、每份文件什么版本」的唯一来源，
    // 有清单就不再逐个 HEAD 问大小，也不用地址、局、代次、随机号拼键。
    const task = captureTaskIdentity(this);
    if (!task) return;
    const manifest = await this.fetchReaderManifest(client, catJson.readerManifestSupported === true);
    if (!isTaskIdentityCurrent(this, task) || (this.stage !== 'inGame' && this.stage !== 'downloading')) return;
    if (manifest === 'denied') {
      this.resetReaderAuthorization(true);
      this.bookReloadPending = true;
      client.clearEtags();
      return;
    }
    if (manifest) {
      await this.applyReaderManifest(client, cat, roleBook, manifest, forceRefresh);
      return;
    }
    this.readerManifest = null;
    this.readerManifestKey = null;

    // 旧电脑没有清单接口：保持原样（逐条 HEAD、按旧键隔离），不报错。
    const paths = this.authorizedReaderPaths(cat, roleBook);
    const legacyVersions = new Map<string, string>();
    const versions = this.cardVersions(cat);
    const nextCardHashes = this.cardHashMap(cat);
    const prevCardHashes = this.readerCardHashes;
    const sameIdentity = this.readerCacheIdentity === authority.authorityIdentity;
    const sameVersions = this.readerCardVersions === versions;
    if (sameIdentity && sameVersions && !forceRefresh && setsEqual(paths, this.readerCachePaths)) {
      return;
    }
    const reuse =
      sameIdentity && this.readerCacheRevision !== null;
    const revision = reuse ? this.readerCacheRevision! : newRandomHex32();
    const scope = authority.withRevision(revision);
    const epoch = ++this.readerCacheEpoch;
    this.readerCacheIdentity = authority.authorityIdentity;
    for (const path of paths) legacyVersions.set(path, authority.identity);
    this.readerCacheRevision = revision;
    this.readerCardVersions = versions;
    this.readerCardHashes = nextCardHashes;
    const previousPaths = this.readerCachePaths;
    this.readerCachePaths = paths;
    const current = () =>
      this.api === client &&
      epoch === this.readerCacheEpoch &&
      this.myRoleId === scope.role &&
      this._sessionId === scope.session &&
      this._generation === scope.generation;
    this.checkingReaderCache = true;
    try {
      if (reuse && !sameVersions) {
        const changedCards = new Set<string>();
        for (const p of new Set([...previousPaths, ...paths])) {
          if (!p.startsWith('/tablet/cards/')) continue;
          if (!paths.has(p) || prevCardHashes.get(p) !== nextCardHashes.get(p)) {
            changedCards.add(p);
          }
        }
        if (changedCards.size > 0) {
          for (const p of changedCards) this.downloadPathSizes.delete(p);
          await this.readerCache.removePaths(scope, changedCards);
          if (!current()) return;
        }
      }
      await this.readerCache.activate(scope, paths, { reuse, versions: legacyVersions });
    } finally {
      if (epoch === this.readerCacheEpoch) this.checkingReaderCache = false;
    }
    if (!current()) return;
    try {
      await this.readerCache.saveSnapshot(
        scope.server,
        scope.device,
        {
          identity: scope.identity,
          revision,
          catalog: catJson,
          book: roleBook,
          page: this.page,
          textMode: false,
        },
        current,
      );
    } catch {
      // ignore
    }
  }

  /** 只有未声明清单能力的旧服务返回 404 才降级；不跨连接记忆失败。 */
  private async fetchReaderManifest(client: TabletApi, supported: boolean): Promise<ReaderManifest | 'denied' | null> {
    const response = await client.get('/tablet/reader/manifest', 8000);
    if (!supported && (response.status === 404 ||
        (response.status === 200 && !response.headers.get('content-type')?.includes('json')))) return null;
    if ([401, 403, 404].includes(response.status)) return 'denied';
    if (response.status === 409) return 'denied';
    if (response.status !== 200) throw new Error('暂时无法获取剧本清单');
    return parseReaderManifest(JSON.parse(await response.text())) ?? 'denied';
  }

  /**
   * 按清单激活本地文件：清单里的版本本地有、摘要也对，就直接算已下载，一次网络图片请求都不发。
   * 版本变了的页先下新的，下完再删旧的。
   */
  private async applyReaderManifest(
    client: TabletApi,
    cat: Catalog,
    roleBook: Record<string, unknown>,
    manifest: ReaderManifest,
    forceRefresh: boolean,
  ): Promise<void> {
    const authority = this.readerScope(client, cat, roleBook);
    const allowed = this.authorizedReaderPaths(cat, roleBook);
    if (!authority || manifest.roleId !== authority.role || manifest.sessionId !== authority.session ||
        manifest.generation !== authority.generation || manifest.storyTitle !== cat.storyTitle ||
        (manifest.storyId && manifest.storyId !== this.confirmedReaderCatalog?.storyId) ||
        manifest.items.some(item => !allowed.has(item.path))) {
      this.resetReaderAuthorization(true);
      return;
    }

    const paths = manifestPaths(manifest);
    const versions = manifestVersions(manifest);
    const totalBytes = manifestTotalBytes(manifest);
    this.downloadTotalBytes = totalBytes ?? 0;
    this.downloadPathSizes.clear();
    for (const item of manifest.items) {
      if (item.size !== null) this.downloadPathSizes.set(item.path, item.size);
    }
    this.readerCache.setMaxBytes(totalBytes !== null
      ? Math.max(1, Math.ceil(totalBytes * 1.2))
      : Number.POSITIVE_INFINITY);

    const manifestKey = JSON.stringify([authority.authorityIdentity, manifest.gameId, [...versions].sort()]);
    if (!forceRefresh && this.readerManifestKey === manifestKey && setsEqual(paths, this.readerCachePaths)) {
      return;
    }

    const epoch = ++this.readerCacheEpoch;
    this.readerCacheIdentity = authority.authorityIdentity;
    const revision = 'manifest-v1';
    const scope = authority.withRevision(revision);
    this.readerCacheRevision = revision;
    this.readerManifest = manifest;
    this.readerManifestKey = manifestKey;
    this.readerCachePaths = paths;
    this.downloadFailed = false;
    const current = () =>
      this.api === client &&
      epoch === this.readerCacheEpoch &&
      this.myRoleId === authority.role &&
      this._sessionId === authority.session &&
      (this.stage === 'inGame' || this.stage === 'downloading');
    this.checkingReaderCache = true;
    try {
      await this.readerCache.activate(scope, paths, { versions });
    } finally {
      if (epoch === this.readerCacheEpoch) this.checkingReaderCache = false;
    }
    if (!current()) return;
    try {
      await this.readerCache.saveSnapshot(
        authority.server,
        authority.device,
        {
          identity: scope.identity,
          revision,
          manifest,
          catalog: this.confirmedReaderCatalog,
          book: roleBook,
          page: this.page,
          textMode: false,
        },
        current,
      );
    } catch {
      // 离线打开上次那局不是必需的：存不下来就算了。
    }
    // 已经存完的同一本不必再进下载页。
    if (this.readerCache.complete || paths.size === 0) this.downloadSkipped = true;
    this.recomputeStage();
  }

  private async restoreReaderSnapshot(client: TabletApi, token: number): Promise<void> {
    const expectedServerAddress = this.serverAddress;
    const isSessionCurrent = () =>
      token === this.connectToken &&
      this.serverAddress === expectedServerAddress &&
      this.api !== null &&
      this.api.base === client.base &&
      this.api.device === client.device;
    try {
      const saved = await this.readerCache.readSnapshot(client.base, client.device);
      if (
        !saved ||
        !isSessionCurrent() ||
        this.catalogConfirmedSinceConnect
      ) {
        return;
      }
      const catJson = saved.catalog as Record<string, unknown>;
      const roleBook = saved.book as Record<string, unknown>;
      const cat = parseCatalog(catJson);
      // A stale local book must not provide a second route around the admission gate.
      if (cat.sessionStarted === false && (!cat.mine ||
          await getPref('localdm.admittedSeat') !== this.seatKey(cat, cat.mine))) return;
      if (!isSessionCurrent() || this.catalogConfirmedSinceConnect) return;
      const authority = this.readerScope(client, cat, roleBook);
      const revision = typeof saved.revision === 'string' ? saved.revision : null;
      if (!authority || !revision) return;
      const scope = authority.withRevision(revision);
      if (saved.identity !== scope.identity) return;
      const allowed = this.authorizedReaderPaths(cat, roleBook);
      const manifest = parseReaderManifest(saved.manifest);
      if (revision === 'manifest-v1' && (!manifest || manifest.roleId !== scope.role ||
          manifest.sessionId !== scope.session || manifest.generation !== scope.generation ||
          manifest.storyTitle !== cat.storyTitle || manifest.items.some(item => !allowed.has(item.path)))) return;
      const paths = manifest ? manifestPaths(manifest) : allowed;
      const versions = manifest ? manifestVersions(manifest) : new Map([...paths].map(path => [path, authority.identity]));
      const epoch = ++this.readerCacheEpoch;
      await this.readerCache.activate(scope, paths, { versions });
      if (!isSessionCurrent() || epoch !== this.readerCacheEpoch || this.catalogConfirmedSinceConnect) return;

      this.catalog = cat;
      this.book = parseRoleBook(roleBook);
      this.confirmedReaderCatalog = catJson;
      this.confirmedReaderBook = roleBook;
      this.readerCacheIdentity = scope.authorityIdentity;
      this.readerManifest = manifest;
      this.readerCacheRevision = revision;
      this.readerCardVersions = this.cardVersions(cat);
      this.readerCachePaths = paths;
      this._sessionId = scope.session;
      this._generation = scope.generation;
      this.myRoleId = scope.role;
      this.rolePageCount = Number(roleBook.sourcePageCount ?? 0);
      this.openedPages = Number(roleBook.openedPages ?? 0);
      this.handbookImagePageCount = Number(
        roleBook.publicHandbookPageCount ?? roleBook.handbookPageCount ?? 0,
      );
      this.handbookErrata = parseHandbookErrata(roleBook.handbookErrata);
      this.handbookPageCount = this.handbookImagePageCount + this.handbookErrata.length;
      this.truthUnlocked = roleBook.truthUnlocked === true;
      this.truthPageCount = this.truthUnlocked ? Number(roleBook.truthPageCount ?? 0) : 0;
      this.page = Math.min(Math.max(1, Number(saved.page ?? 1)), Math.max(1, this.rolePageCount));
      this.isAdmin = false;
      this.section = 'book';
      this.online = false;
      this.readerSnapshotRestored = true;
      this.downloadSkipped = true;
      this.recomputeStage();
      void this.bindReaderNotes();
      this.notify();
    } catch {
      if (isSessionCurrent()) {
        this.resetReaderAuthorization(false);
      }
    }
  }

  async prepareReaderCache(): Promise<void> {
    const client = this.api;
    if (!client || !this.readerCacheCanPrepare || this.readerCacheBusy) return;
    const epoch = this.readerCacheEpoch;
    this.downloadStartedAt = Date.now();
    this.downloadSpaceShortage = null;
    this.downloadFailed = false;
    const current = () =>
      this.api === client && epoch === this.readerCacheEpoch && this.online;
    this.checkingReaderCache = true;
    this.notify();
    try {
      if (this.readerCache.lastError !== null) {
        await this.readerCache.recheck();
        if (!current()) return;
      }

      // 有清单时大小已经听过一遍，不再逐个 HEAD；没有清单的旧电脑才保留原来的累加逻辑。
      const allPaths = Array.from(this.readerCachePaths);
      const pendingSizePaths: string[] = [];
      let totalBytes = 0;
      let unknownCount = 0;
      let networkErrors = 0;

      for (const path of allPaths) {
        if (this.readerCache.has(path)) {
          const cachedSize = this.readerCache.byteSize(path);
          if (cachedSize !== null) {
            this.downloadPathSizes.set(path, cachedSize);
            totalBytes += cachedSize;
            continue;
          }
        }
        const known = this.downloadPathSizes.get(path);
        if (known !== undefined) {
          totalBytes += known;
        } else {
          pendingSizePaths.push(path);
        }
      }

      for (let i = 0; this.readerManifest === null && i < pendingSizePaths.length; i += 2) {
        if (!current()) return;
        const batch = pendingSizePaths.slice(i, i + 2);
        await Promise.all(
          batch.map((path) =>
            sharedImageLoadScheduler
              .schedule({
                key: `head:${path}`,
                priority: 'low',
                scope: 'cache-prepare',
                task: async (signal) => {
                  try {
                    const size = await client.contentLength(path, { signal });
                    if (!current()) return;
                    if (size !== null) {
                      this.downloadPathSizes.set(path, size);
                      totalBytes += size;
                    } else {
                      unknownCount += 1;
                    }
                  } catch (err) {
                    if (isAbortError(err)) return;
                    networkErrors += 1;
                    unknownCount += 1;
                  }
                },
              })
              .catch(() => {}),
          ),
        );
      }

      if (!current()) return;
      if (this.readerManifest === null && pendingSizePaths.length > 0 && networkErrors === pendingSizePaths.length) {
        this.downloadFailed = true;
        return;
      }

      // 有清单时总量已经在拿清单时定好，这里不再按 HEAD 的结果覆盖，免得把不齐的大小当总量。
      if (this.readerManifest === null) {
        if (unknownCount === 0 && totalBytes > 0) {
          this.downloadTotalBytes = totalBytes;
          this.readerCache.setMaxBytes(Math.ceil(totalBytes * 1.2));
        } else {
          this.downloadTotalBytes = totalBytes > 0 && unknownCount === 0 ? totalBytes : 0;
          this.readerCache.setMaxBytes(Number.POSITIVE_INFINITY);
        }
      }

      // 只有总量齐全时才敢断言「装得下 / 装不下」。
      if (this.downloadTotalBytes > 0) {
        const available = getAvailableDiskSpace();
        const needed = Math.max(0, this.downloadTotalBytes - this.readerCache.usedBytes);
        if (available !== null && available < needed) {
          const staleBytes = await this.readerCache.staleBytes().catch(() => 0);
          if (!current()) return;
          this.downloadSpaceShortage = { requiredBytes: needed, availableBytes: available, staleBytes };
          return;
        }
      }
    } finally {
      if (epoch === this.readerCacheEpoch) {
        this.checkingReaderCache = false;
        this.notify();
      }
    }
    if (!current()) return;
    this.downloadFailed = false;
    await this.readerCache.prepare(
      async (path) => {
        if (!current() || !this.readerCachePaths.has(path)) return null;
        const cardPath = /^\/tablet\/cards\/([^/]+)\/(front|back)$/.exec(path);
        const key = cardPath ? this.cardKey(decodeURIComponent(cardPath[1]!), cardPath[2]!) : null;
        const hash = key?.slice(key.lastIndexOf('|') + 1);
        const bytes = await sharedImageLoadScheduler.schedule({
          key: `cache:${epoch}:${this.readerCacheIdentity}:${path}`,
          priority: 'low',
          scope: 'cache-prepare',
          task: (signal) => client.imageBytes(hash ? this.cardDownloadPath(path, hash) : path, { signal }),
        });
        if (!bytes || !current() || !this.readerCachePaths.has(path)) return null;
        return current() ? bytes : null;
      },
      {
        onProgress: () => {
          if (current()) this.notify();
        },
      },
    );
    if (current()) {
      if (this.readerCache.lastError !== null) {
        this.downloadFailed = true;
      }
      // 仅预热每类阅读页前 3 页 2048px 图与全部轻量 480px 线索缩略图，避免全量大图预解码触发 iOS Jetsam 内存强杀。
      const warmLocalPages: string[] = [];
      for (const path of this.readerCachePaths) {
        if (/^\/tablet\/(role|handbook|truth)\/source\/([1-3])$/.test(path)) {
          const uri = this.readerCache.fileUrl(path);
          if (uri) warmLocalPages.push(uri);
        }
      }
      if (warmLocalPages.length > 0) {
        warmCachedImages(warmLocalPages);
      }
      const thumbUrls: string[] = [];
      let thumbHeaders: Record<string, string> | undefined;
      for (const card of this.catalog.cards) {
        if (!card.isAvailable) continue;
        const front = cardThumbImageSource(this, card.cardId, 'front');
        if (front.kind === 'uri' && front.uri) {
          thumbUrls.push(front.uri);
          if (!thumbHeaders && front.headers) thumbHeaders = front.headers;
        }
      }
      // expo-image 网页预热会丢弃身份头，认证下载已完成，不再匿名重复索取卡面。
      if (thumbUrls.length > 0 && Platform.OS !== 'web') {
        warmCachedImages(thumbUrls, { headers: thumbHeaders });
      }
      this.notify();
    }
  }

  cancelReaderCache(): void {
    ++this.readerCacheEpoch;
    this.checkingReaderCache = false;
    sharedImageLoadScheduler.cancelScope('cache-prepare');
    this.readerCache.cancel();
    this.notify();
  }

  async clearReaderCache(): Promise<void> {
    this.downloadDisabled = true;
    this.downloadSkipped = true;
    this.recomputeStage();
    if (this.readerCacheIdentity) await setPref(`localdm.downloadDisabled.${this.readerCacheIdentity}`, 'true');
    const epoch = this.readerCacheEpoch;
    await this.readerCache.clear();
    this.readerManifestKey = null;
    this.readerCardVersions = null;
    this.downloadTotalBytes = 0;
    this.downloadPathSizes.clear();
    this.downloadSpaceShortage = null;
    this.downloadFailed = false;
    if (epoch === this.readerCacheEpoch) this.notify();
  }
}
