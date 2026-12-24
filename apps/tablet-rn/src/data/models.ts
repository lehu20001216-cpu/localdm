import { publicHostModelLabel } from '../../../hostModelName';

// 字段名与电脑端 /tablet/* 接口逐字一致。

export interface Role {
  roleId: string;
  displayName: string;
  publicDescription?: string | null;
  publicImageUrl?: string | null;
  seatImage?: string | null;
  /** 电脑端仅为已有公开裁框的角色提供，和整套头像是否齐全无关。 */
  seatArtImageKey?: string | null;
}

export interface ClueGroupMeta {
  rawKey: string;
  displayName: string;
  sortOrder: number;
}

export interface ClueCard {
  cardId: string;
  displayName: string;
  groupName: string;
  groupDisplayName?: string | null;
  groupSortOrder?: number | null;
  phaseId?: string | null;
  phaseTitle?: string | null;
  sourceOrder: number;
  isAvailable: boolean;
  notReadyReason?: string | null;
  hasBack: boolean;
  frontWidth?: number | null;
  frontHeight?: number | null;
  backWidth?: number | null;
  backHeight?: number | null;
  inspected?: boolean;
  inspectedAt?: string | null;
  inspectedText?: string | null;
  frontHash?: string | null;
  backHash?: string | null;
  recipientRoleId?: string | null;
}

export function cardFrontAspectRatio(card: ClueCard): number | null {
  if (
    card.frontWidth != null &&
    card.frontHeight != null &&
    card.frontWidth > 0 &&
    card.frontHeight > 0
  ) {
    return card.frontWidth / card.frontHeight;
  }
  return null;
}

export function cardFaceAspectRatio(card: ClueCard, showBack: boolean): number {
  if (showBack && card.hasBack && card.backWidth && card.backHeight && card.backWidth > 0 && card.backHeight > 0) {
    return card.backWidth / card.backHeight;
  }
  return cardFrontAspectRatio(card) ?? 1.5;
}

export interface CardViewState {
  seen: boolean;
  showBack: boolean;
  version: number;
}

export interface TabletAdministrativeIdentity {
  sessionId: string;
  generation: number;
  roleId: string | null;
  claimEpoch: number;
  transitionEpoch: number;
  instanceId: string;
}

export interface Catalog {
  publicCoverUrl?: string | null;
  sessionStarted?: boolean;
  storyTitle: string;
  storyState: string; // 'None' | 'Preparing' | 'Ready'
  storyId?: string | null;
  packageId?: string | null;
  phaseId?: string | null;
  generation: number;
  sessionId: string | null;
  roles: Role[];
  cards: ClueCard[];
  clueGroups?: ClueGroupMeta[];
  claimedRoles: Set<string>;
  mine: string | null;
  isAdmin: boolean;
  hasAdmin?: boolean;
  taskIdentity?: TabletAdministrativeIdentity;
  /** 同局在线与离线设备列表。 */
  devices?: {
    id: string;
    label: string;
    isAdmin: boolean;
    isSelf: boolean;
    roleId?: string | null;
    roleName?: string | null;
    online?: boolean;
    takeoverToken?: string | null;
    takenOverRoleId?: string | null;
    lastSeenSecondsAgo?: number | null;
    takeoverAvailableInSeconds?: number | null;
  }[];
  hasCardViews: boolean;
  cardViews: Record<string, CardViewState>;
  avatars?: Record<string, string>;
  readingStages?: RoleReadingStagePlan | null;
}

/** Only a fresh, server-issued offer can unlock the confirmation UI. */
export function seatTakeoverToken(catalog: Catalog, role: string): string | null {
  if (catalog.mine || !catalog.claimedRoles.has(role)) return null;
  const device = catalog.devices?.find(d => d.roleId === role && !d.isSelf && d.online === false);
  return typeof device?.takeoverToken === 'string' && device.takeoverToken.length > 0
    ? device.takeoverToken : null;
}

export interface Block {
  blockId: string;
  kind: string;
  text: string;
  sourcePageNumber?: number | null;
}

export interface Chapter {
  title: string;
  blocks: Block[];
}

export interface RoleReadingStage {
  stageIndex: number;
  stageId: string;
  label: string;
  startPage: number;
  endPage: number;
  stopEvidence?: string | null;
}

export interface RoleReadingStagePlan {
  allowedStageIndex: number;
  allowedMaxPage: number;
  stages: RoleReadingStage[];
}

export interface RoleBook {
  /** 仅由电脑核验首张物理页确为已公开的同页封面后提供。 */
  coverPageOffset?: 1;
  storyTitle: string;
  chapters: Chapter[];
}

export interface TextChatBlock {
  kind: 'text';
  text: string;
}

export interface ClueCardRef {
  cardId: string;
  label: string;
  side?: 'front' | 'back';
  hasBack?: boolean;
  badge?: string;
  meta?: string;
}

export interface ClueCardChatBlock {
  kind: 'clue_card';
  cards: ClueCardRef[];
  layout?: 'default' | 'fan' | 'photo' | 'clue';
}

export type EntityLinkTargetType = 'card' | 'role_page' | 'manual_page';

export interface EntityLinkChatBlock {
  kind: 'entity_link';
  targetType: EntityLinkTargetType;
  targetId: string;
  label: string;
  page?: number;
}

export interface ActionCardChatBlock {
  kind: 'action_card';
  proposalKind: string;
  label: string;
  materialId?: string;
  minutes?: number;
}

/**
 * 私聊里的专属音频卡：只在收到它的平板播放。
 * url 是相对路径（/tablet/audio/{cueId}），播放时带设备会话去取。
 */
export interface AudioClipChatBlock {
  kind: 'audio_clip';
  cueId: string;
  label: string;
  url: string;
  durationSeconds?: number;
  targetRoleId?: string;
  metaLabel?: string;
  isPrivate?: boolean;
  isExpired?: boolean;
  alignment?: 'left' | 'right';
  demoFraction?: number;
}

export type ChatMessageBlock =
  | TextChatBlock
  | ClueCardChatBlock
  | EntityLinkChatBlock
  | ActionCardChatBlock
  | AudioClipChatBlock;

export interface PublicMessage {
  hostModelLabel?: string;
  messageId?: string;
  sequence: number;
  author: string; // 'Host' | 'Player' | 'System'
  kind: string; // 'HostReply' | 'PlayerSpeech' | 'FlowEvent'
  text: string;
  createdAt: Date;
  blocks?: ChatMessageBlock[];
  speakerRoleId?: string;
  speakerName?: string;
  speakerSeat?: number;
  isPeer?: boolean;
  pending?: boolean;
  settled?: boolean;
  isGoldDivider?: boolean;
  enterDelayMs?: number;
}

export interface PrivateMessage {
  sequence: number;
  role: 'user' | 'assistant';
  text: string;
  createdAt: Date;
  blocks?: ChatMessageBlock[];
  pending?: boolean;
  settled?: boolean;
  enterDelayMs?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseClueCardRef(raw: unknown): ClueCardRef | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.cardId !== 'string' || raw.cardId.trim().length === 0) return null;
  const cardId = raw.cardId.trim();
  const label = typeof raw.label === 'string' && raw.label.trim().length > 0 ? raw.label : cardId;
  const side = raw.side === 'front' || raw.side === 'back' ? raw.side : undefined;
  const hasBack = typeof raw.hasBack === 'boolean' ? raw.hasBack : undefined;
  return {
    cardId,
    label,
    ...(side ? { side } : {}),
    ...(hasBack !== undefined ? { hasBack } : {}),
  };
}

export function parseChatMessageBlock(raw: unknown): ChatMessageBlock | null {
  if (!isRecord(raw) || typeof raw.kind !== 'string') return null;
  switch (raw.kind) {
    case 'text':
      if (typeof raw.text !== 'string') return null;
      return { kind: 'text', text: raw.text };
    case 'clue_card': {
      if (!Array.isArray(raw.cards)) return null;
      const cards = raw.cards.flatMap((item) => {
        const parsed = parseClueCardRef(item);
        return parsed ? [parsed] : [];
      });
      if (cards.length === 0) return null;
      return { kind: 'clue_card', cards };
    }
    case 'entity_link': {
      if (
        (raw.targetType !== 'card' && raw.targetType !== 'role_page' && raw.targetType !== 'manual_page') ||
        typeof raw.targetId !== 'string' ||
        raw.targetId.trim().length === 0 ||
        typeof raw.label !== 'string' ||
        raw.label.trim().length === 0
      ) {
        return null;
      }
      const page =
        typeof raw.page === 'number' && Number.isInteger(raw.page) && raw.page >= 1
          ? raw.page
          : undefined;
      return {
        kind: 'entity_link',
        targetType: raw.targetType,
        targetId: raw.targetId,
        label: raw.label,
        ...(page !== undefined ? { page } : {}),
      };
    }
    case 'action_card': {
      if (
        typeof raw.proposalKind !== 'string' ||
        raw.proposalKind.trim().length === 0 ||
        typeof raw.label !== 'string' ||
        raw.label.trim().length === 0
      ) {
        return null;
      }
      const materialId =
        typeof raw.materialId === 'string' && raw.materialId.trim().length > 0
          ? raw.materialId
          : undefined;
      const minutes =
        typeof raw.minutes === 'number' && Number.isInteger(raw.minutes) && raw.minutes > 0
          ? raw.minutes
          : undefined;
      return {
        kind: 'action_card',
        proposalKind: raw.proposalKind,
        label: raw.label,
        ...(materialId !== undefined ? { materialId } : {}),
        ...(minutes !== undefined ? { minutes } : {}),
      };
    }
    case 'audio_clip': {
      if (
        typeof raw.cueId !== 'string' ||
        raw.cueId.trim().length === 0 ||
        typeof raw.label !== 'string' ||
        raw.label.trim().length === 0 ||
        typeof raw.url !== 'string' ||
        raw.url.trim().length === 0
      ) {
        return null;
      }
      const durationSeconds =
        typeof raw.durationSeconds === 'number' && Number.isFinite(raw.durationSeconds) && raw.durationSeconds > 0
          ? raw.durationSeconds
          : undefined;
      const targetRoleId =
        typeof raw.targetRoleId === 'string' && raw.targetRoleId.trim().length > 0
          ? raw.targetRoleId
          : undefined;
      const metaLabel =
        typeof raw.metaLabel === 'string' && raw.metaLabel.trim().length > 0
          ? raw.metaLabel
          : undefined;
      const isPrivate = typeof raw.isPrivate === 'boolean' ? raw.isPrivate : undefined;
      const isExpired = typeof raw.isExpired === 'boolean' ? raw.isExpired : undefined;
      return {
        kind: 'audio_clip',
        cueId: raw.cueId,
        label: raw.label,
        url: raw.url,
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
        ...(targetRoleId !== undefined ? { targetRoleId } : {}),
        ...(metaLabel !== undefined ? { metaLabel } : {}),
        ...(isPrivate !== undefined ? { isPrivate } : {}),
        ...(isExpired !== undefined ? { isExpired } : {}),
      };
    }
    default:
      return null;
  }
}

export function parseChatMessageBlocks(raw: unknown): ChatMessageBlock[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const blocks = raw.flatMap((item) => {
    const parsed = parseChatMessageBlock(item);
    return parsed ? [parsed] : [];
  });
  return blocks.length > 0 ? blocks : undefined;
}

export interface PhaseItem {
  title: string;
  status: string; // 'Done' | 'Current' | 'Upcoming'
}

export interface UiControl {
  kind: string;
  label: string;
  visible: boolean;
  enabled: boolean;
}

/** 等人入座时还没有 /tablet/ui，管理员从目录里的平板名单认 */
export function adminCaption(devices: Catalog['devices']): string {
  const names = (devices ?? []).filter(d => d.isAdmin).map(d => d.roleName || d.label);
  return names.length
    ? '管理员：' + names.join('、')
    : '还没有管理员，请在电脑上选一位';
}

import { readPalette, type PalettePair } from '../../../../design/tokens/runtimePalette';

// 旧主机可以不传。拒绝把动态发现的供应商 ID、说明、地址等当作公开名称。
export type HostModelLabel = string;

export interface HintTopicState {
  topicLabel: string;
  hintLevelGiven: number;
  maxHintLevel: number;
  isExhausted: boolean;
  isSolved: boolean;
}

export type RoundCountdownStatus = 'Idle' | 'Running' | 'Paused' | 'Expired';

export interface RoundCountdown {
  status: RoundCountdownStatus;
  totalSeconds: number;
  remainingSeconds: number;
  targetUtc?: string | null;
  version: number;
}

export interface PhaseClueGroup {
  groupName: string;
  displayName: string;
  cardCount?: number;
}

export interface TableUi {
  hostModelLabel?: HostModelLabel;
  paletteOverrides?: PalettePair;
  adminRoleNames?: string[];
  remainingCheckpoints?: number;
  remainingCheckpointLabels?: string[];
  canOverrideCheckpointGate?: boolean;
  canAdvanceNow?: boolean;
  phaseNewClueGroups?: PhaseClueGroup[];
  sessionId: string;
  contentGeneration: number;
  phaseId: string;
  revision: number;
  phaseTitle: string;
  phaseIndex: number;
  phaseCount: number;
  hint: string | null;
  phases: PhaseItem[];
  controls: UiControl[];
  controlsNote: string;
  pendingMaterialCount: number;
  releasedMaterialCount: number;
  previousPhaseTitle: string | null;
  reviewUnlocked: boolean;
  reviewPageCount: number;
  hintTopics?: string[];
  hintTopicStates?: HintTopicState[];
  hostActions?: { opening: boolean; askStatus: boolean; askRules: boolean; replay: boolean; confirmCorrection: boolean; dismissCorrection: boolean; correctionId: string | null; correctionText: string | null } | null;
  countdown?: RoundCountdown | null;
  phaseElapsedSeconds?: number;
}

export interface TabletSubmissionOwnView {
  values: string[];
  submittedAt: string;
}

interface TabletSubmissionCommon {
  submissionId: string;
  title: string;
  mySubmission: TabletSubmissionOwnView | null;
  submittedCount: number;
  requiredCount: number;
  allCollected: boolean;
  revealed: boolean;
}

export type TabletSubmissionItem =
  | (TabletSubmissionCommon & { kind: 'Passcode'; options: []; allowMultiple: false })
  | (TabletSubmissionCommon & { kind: 'SecretText'; options: []; allowMultiple: false })
  | (TabletSubmissionCommon & { kind: 'SecretChoice'; options: string[]; allowMultiple: boolean });

export interface TabletSubmissionsSnapshot {
  sessionId: string;
  generation: number;
  phaseId: string;
  revision: number;
  items: TabletSubmissionItem[];
}

export interface TabletSubmissionResponse {
  ok: boolean;
  code: string;
  message: string;
  item: TabletSubmissionItem | null;
}

export interface PackageSummary {
  id: string;
  publicCoverUrl?: string | null;
  title: string;
  playerCount: number;
  durationMinutes?: number | null;
  synopsis?: string | null;
  roles?: { name: string; description: string; imageUrl: string | null }[];
}

export interface AdminActionContext {
  sessionId: string;
  contentGeneration: number;
  phaseId: string;
  expectedRevision: number;
  roleId?: string | null;
  claimEpoch?: number;
  transitionEpoch?: number;
  instanceId?: string;
  correctionId?: string | null;
}

export type Stage =
  | 'connect'
  | 'lobby'
  | 'waitingStory'
  | 'opened'
  | 'pickRole'
  | 'downloading'
  | 'inGame';
export type Section = 'book' | 'cards' | 'manual' | 'talk' | 'whisper' | 'board' | 'timeline';
export type NightMode = 'off' | 'dim' | 'invert';
export type ThemeModePref = 'dark' | 'light' | 'system';
export type GlassStylePref = 'clear' | 'regular' | 'solid';
export type DraftPaperStyle = 'blank' | 'lined' | 'grid';

export const DRAFT_PAPER_LABELS: Record<DraftPaperStyle, string> = {
  blank: '空白',
  lined: '横线',
  grid: '方格',
};

export function parseCardViews(raw: unknown): Record<string, CardViewState> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, CardViewState> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const obj = v as Record<string, unknown>;
      result[k] = {
        seen: obj.seen === true,
        showBack: obj.showBack === true,
        version: typeof obj.version === 'number' ? Math.trunc(obj.version) : 0,
      };
    }
  }
  return result;
}

export function parseRole(j: Record<string, unknown>): Role {
  return {
    roleId: String(j.roleId ?? ''),
    displayName: String(j.displayName ?? ''),
    publicDescription: typeof j.publicDescription === 'string' ? j.publicDescription : null,
    seatArtImageKey: typeof j.seatArtImageKey === 'string' && /^[0-9a-f]{64}$/.test(j.seatArtImageKey)
      ? j.seatArtImageKey : null,
    seatImage: typeof j.seatImage === 'string' && /^[0-9a-f]{64}$/.test(j.seatImage) ? j.seatImage : null,
    publicImageUrl: typeof j.publicImageUrl === 'string' ? j.publicImageUrl : null,
  };
}

export function parseClueCard(j: Record<string, unknown>): ClueCard {
  return {
    cardId: String(j.cardId ?? ''),
    displayName: String(j.displayName ?? ''),
    groupName: String(j.groupName ?? ''),
    groupDisplayName: typeof j.groupDisplayName === 'string' && j.groupDisplayName.trim().length > 0
      ? j.groupDisplayName.trim()
      : null,
    groupSortOrder: typeof j.groupSortOrder === 'number' && Number.isFinite(j.groupSortOrder)
      ? Math.trunc(j.groupSortOrder)
      : null,
    phaseId: typeof j.phaseId === 'string' && j.phaseId.trim().length > 0 ? j.phaseId.trim() : null,
    phaseTitle: typeof j.phaseTitle === 'string' && j.phaseTitle.trim().length > 0 ? j.phaseTitle.trim() : null,
    sourceOrder: typeof j.sourceOrder === 'number' ? Math.trunc(j.sourceOrder) : 0,
    isAvailable: j.isAvailable === true,
    notReadyReason: typeof j.notReadyReason === 'string' ? j.notReadyReason : null,
    hasBack: j.hasBack === true,
    backWidth: typeof j.backWidth === 'number' ? j.backWidth : null,
    backHeight: typeof j.backHeight === 'number' ? j.backHeight : null,
    inspected: j.inspected === true,
    inspectedAt: j.inspected === true && typeof j.inspectedAt === 'string' ? j.inspectedAt : null,
    inspectedText: j.inspected === true && typeof j.inspectedText === 'string' ? j.inspectedText : null,
    frontWidth: typeof j.frontWidth === 'number' ? Math.trunc(j.frontWidth) : null,
    frontHeight: typeof j.frontHeight === 'number' ? Math.trunc(j.frontHeight) : null,
    frontHash: typeof j.frontHash === 'string' ? j.frontHash : null,
    backHash: typeof j.backHash === 'string' ? j.backHash : null,
    recipientRoleId: typeof j.recipientRoleId === 'string' && j.recipientRoleId.trim().length > 0
      ? j.recipientRoleId.trim()
      : null,
  };
}

export function parseCatalog(j: Record<string, unknown>): Catalog {
  const rolesRaw = Array.isArray(j.roles) ? j.roles : [];
  const cardsRaw = Array.isArray(j.cards) ? j.cards : [];
  const clueGroupsRaw = Array.isArray(j.clueGroups) ? j.clueGroups : [];
  const clueGroups: ClueGroupMeta[] = [];
  for (const item of clueGroupsRaw) {
    if (!isRecord(item) || typeof item.rawKey !== 'string' || !item.rawKey.trim()) continue;
    const displayName = typeof item.displayName === 'string' ? item.displayName.trim() : '';
    const sortOrder = typeof item.sortOrder === 'number' && Number.isFinite(item.sortOrder)
      ? Math.trunc(item.sortOrder)
      : clueGroups.length;
    clueGroups.push({ rawKey: item.rawKey, displayName, sortOrder });
  }
  const claimedRaw = Array.isArray(j.claimedRoles) ? j.claimedRoles : [];
  const readingStages = parseRoleReadingStagePlan(j.readingStages);
  const avatarsRaw = j.avatars && typeof j.avatars === 'object' && !Array.isArray(j.avatars)
    ? (j.avatars as Record<string, unknown>)
    : {};
  const avatars: Record<string, string> = {};
  for (const [k, v] of Object.entries(avatarsRaw)) {
    if (typeof v === 'string' && v.length > 0) {
      avatars[k] = v;
    }
  }
  return {
    avatars,
    publicCoverUrl: typeof j.publicCoverUrl === 'string' ? j.publicCoverUrl : null,
    sessionStarted: typeof j.sessionStarted === 'boolean' ? j.sessionStarted : undefined,
    storyTitle: String(j.storyTitle ?? ''),
    storyState: typeof j.storyState === 'string' ? j.storyState : 'Ready',
    storyId: typeof j.storyId === 'string' && j.storyId.length > 0 ? j.storyId : null,
    packageId: typeof j.packageId === 'string' && j.packageId.length > 0 ? j.packageId : null,
    phaseId: typeof j.phaseId === 'string' && j.phaseId.length > 0 ? j.phaseId : null,
    generation: typeof j.generation === 'number' ? Math.trunc(j.generation) : 0,
    sessionId: typeof j.sessionId === 'string' ? j.sessionId : null,
    roles: rolesRaw.map((r) => parseRole(r as Record<string, unknown>)),
    cards: cardsRaw.map((c) => parseClueCard(c as Record<string, unknown>)),
    ...(clueGroups.length > 0 ? { clueGroups } : {}),
    claimedRoles: new Set(claimedRaw.map((x) => String(x))),
    mine: typeof j.mine === 'string' ? j.mine : null,
    isAdmin: j.isAdmin === true,
    hasAdmin: j.hasAdmin === true,
    taskIdentity: j.taskIdentity && typeof j.taskIdentity === 'object'
      ? j.taskIdentity as TabletAdministrativeIdentity
      : undefined,
    devices: Array.isArray(j.devices) ? j.devices as NonNullable<Catalog['devices']> : [],
    hasCardViews: Boolean(j.cardViews && typeof j.cardViews === 'object' && !Array.isArray(j.cardViews)),
    cardViews: parseCardViews(j.cardViews),
    ...(readingStages ? { readingStages } : {}),
  };
}

export function parseRoleReadingStagePlan(raw: unknown): RoleReadingStagePlan | null {
  if (!isRecord(raw) || !Array.isArray(raw.stages) || raw.stages.length === 0) return null;
  const stages: RoleReadingStage[] = [];
  for (let i = 0; i < raw.stages.length; i++) {
    const item = raw.stages[i];
    if (!isRecord(item)) return null;
    const startPage = typeof item.startPage === 'number' && Number.isSafeInteger(item.startPage) ? item.startPage : 0;
    const endPage = typeof item.endPage === 'number' && Number.isSafeInteger(item.endPage) ? item.endPage : 0;
    if (startPage < 1 || endPage < startPage) return null;
    const stageIndex = typeof item.stageIndex === 'number' && Number.isSafeInteger(item.stageIndex) && item.stageIndex >= 1
      ? item.stageIndex
      : i + 1;
    const stageId = typeof item.stageId === 'string' && item.stageId.trim() ? item.stageId.trim() : `stage-${stageIndex}`;
    const label = typeof item.label === 'string' && item.label.trim() ? item.label.trim() : `第 ${stageIndex} 阶段`;
    const stopEvidence = typeof item.stopEvidence === 'string' && item.stopEvidence.trim() ? item.stopEvidence.trim() : null;
    stages.push({ stageIndex, stageId, label, startPage, endPage, stopEvidence });
  }
  const allowedStageIndex = typeof raw.allowedStageIndex === 'number' && Number.isSafeInteger(raw.allowedStageIndex)
    ? Math.max(1, Math.min(stages.length, raw.allowedStageIndex))
    : 1;
  const stageEnd = stages[allowedStageIndex - 1]!.endPage;
  const allowedMaxPage = typeof raw.allowedMaxPage === 'number' && Number.isSafeInteger(raw.allowedMaxPage) && raw.allowedMaxPage >= 1
    ? Math.min(raw.allowedMaxPage, stages[stages.length - 1]!.endPage)
    : stageEnd;
  return { allowedStageIndex, allowedMaxPage, stages };
}

export function parseRoleBook(j: Record<string, unknown>): RoleBook {
  const chaptersRaw = Array.isArray(j.chapters) ? j.chapters : [];
  return {
    storyTitle: String(j.storyTitle ?? ''),
    ...(j.coverPageOffset === 1 && Number.isSafeInteger(j.sourcePageCount) && Number(j.sourcePageCount) > 1
      ? { coverPageOffset: 1 as const } : {}),
    chapters: chaptersRaw.map((cRaw) => {
      const c = cRaw as Record<string, unknown>;
      const title = String(c.title ?? '');
      const chId = typeof c.chapterId === 'string' ? c.chapterId : title;
      const blocksRaw = Array.isArray(c.blocks) ? c.blocks : [];
      return {
        title,
        blocks: blocksRaw.map((bRaw, index) => {
          const b = bRaw as Record<string, unknown>;
          return {
            blockId: typeof b.blockId === 'string' ? b.blockId : `${chId}-block-${index}`,
            kind: String(b.kind ?? 'Paragraph'),
            text: String(b.text ?? ''),
            sourcePageNumber: typeof b.sourcePageNumber === 'number' ? Math.trunc(b.sourcePageNumber) : null,
          };
        }),
      };
    }),
  };
}

export function parsePublicMessage(j: Record<string, unknown>): PublicMessage {
  const created = typeof j.createdAt === 'string' ? new Date(j.createdAt) : new Date();
  const blocks = parseChatMessageBlocks(j.blocks);
  const speakerRoleId =
    typeof j.speakerRoleId === 'string' && j.speakerRoleId.trim().length > 0
      ? j.speakerRoleId.trim()
      : undefined;
  const speakerName =
    typeof j.speakerName === 'string' && j.speakerName.trim().length > 0
      ? j.speakerName.trim()
      : undefined;
  const speakerSeat =
    typeof j.speakerSeat === 'number' && Number.isInteger(j.speakerSeat) && j.speakerSeat >= 1
      ? j.speakerSeat
      : undefined;
  return {
    sequence: typeof j.sequence === 'number' ? Math.trunc(j.sequence) : 0,
    ...(typeof j.messageId === 'string' ? { messageId: j.messageId } : {}),
    ...(j.author === 'Host' && j.kind === 'HostReply' && typeof j.hostModelLabel === 'string'
      ? { hostModelLabel: publicHostModelLabel(j.hostModelLabel) }
      : {}),
    author: String(j.author ?? 'System'),
    kind: String(j.kind ?? 'FlowEvent'),
    text: String(j.text ?? ''),
    createdAt: Number.isNaN(created.getTime()) ? new Date() : created,
    ...(blocks ? { blocks } : {}),
    ...(speakerRoleId ? { speakerRoleId } : {}),
    ...(speakerName ? { speakerName } : {}),
    ...(speakerSeat !== undefined ? { speakerSeat } : {}),
  };
}

export function parsePrivateMessage(raw: unknown): PrivateMessage | null {
  if (!isRecord(raw)) return null;
  const message = raw;
  if (
    typeof message.sequence !== 'number' || !Number.isInteger(message.sequence) || message.sequence < 1 ||
    (message.role !== 'user' && message.role !== 'assistant') ||
    typeof message.text !== 'string' || typeof message.createdAt !== 'string'
  ) {
    return null;
  }
  const createdAt = new Date(message.createdAt);
  if (Number.isNaN(createdAt.getTime())) return null;
  const blocks = parseChatMessageBlocks(message.blocks);
  return {
    sequence: message.sequence,
    role: message.role,
    text: message.text,
    createdAt,
    ...(blocks ? { blocks } : {}),
  };
}

export function parsePrivateMessages(raw: unknown): PrivateMessage[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((message) => {
    const parsed = parsePrivateMessage(message);
    return parsed ? [parsed] : [];
  });
}

export function parseTableUi(j: Record<string, unknown>): TableUi {
  const phasesRaw = Array.isArray(j.phases) ? j.phases : [];
  const controlsRaw = Array.isArray(j.controls) ? j.controls : [];
  return {
    hostModelLabel: publicHostModelLabel(j.hostModelLabel),
    paletteOverrides: readPalette(j.paletteOverrides),
    remainingCheckpoints: typeof j.remainingCheckpoints === 'number' ? Math.max(0, Math.trunc(j.remainingCheckpoints)) : 0,
    remainingCheckpointLabels: Array.isArray(j.remainingCheckpointLabels)
      ? j.remainingCheckpointLabels.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim())
      : [],
    canOverrideCheckpointGate: j.canOverrideCheckpointGate === true,
    canAdvanceNow: j.canAdvanceNow === true,
    phaseNewClueGroups: Array.isArray(j.phaseNewClueGroups)
      ? j.phaseNewClueGroups.flatMap((raw) => {
          if (!raw || typeof raw !== 'object') return [];
          const r = raw as Record<string, unknown>;
          const groupName = typeof r.groupName === 'string' ? r.groupName.trim() : '';
          const displayName = typeof r.displayName === 'string' ? r.displayName.trim() : '';
          if (!groupName || !displayName) return [];
          const cardCount = typeof r.cardCount === 'number' && Number.isFinite(r.cardCount)
            ? Math.max(0, Math.trunc(r.cardCount))
            : undefined;
          return [{ groupName, displayName, ...(cardCount !== undefined ? { cardCount } : {}) }];
        })
      : [],
    adminRoleNames: Array.isArray(j.adminRoleNames)
      ? j.adminRoleNames.filter((s): s is string => typeof s === 'string' && s.trim().length > 0) : [],
    sessionId: typeof j.sessionId === 'string' ? j.sessionId : '',
    contentGeneration: typeof j.contentGeneration === 'number' ? Math.trunc(j.contentGeneration) : 0,
    phaseId: typeof j.phaseId === 'string' ? j.phaseId : '',
    revision: typeof j.revision === 'number' ? Math.trunc(j.revision) : 0,
    phaseTitle: String(j.phaseTitle ?? ''),
    phaseIndex: typeof j.phaseIndex === 'number' ? Math.trunc(j.phaseIndex) : 0,
    phaseCount: typeof j.phaseCount === 'number' ? Math.trunc(j.phaseCount) : 1,
    hint: typeof j.hint === 'string' ? j.hint : null,
    phases: phasesRaw.map((pRaw) => {
      const p = pRaw as Record<string, unknown>;
      return { title: String(p.title ?? ''), status: String(p.status ?? 'Upcoming') };
    }),
    controls: controlsRaw.map((cRaw) => {
      const c = cRaw as Record<string, unknown>;
      return {
        kind: String(c.kind ?? ''),
        label: String(c.label ?? ''),
        visible: c.visible === true,
        enabled: c.enabled === true,
      };
    }),
    controlsNote: typeof j.controlsNote === 'string' ? j.controlsNote : '',
    pendingMaterialCount: typeof j.pendingMaterialCount === 'number' ? Math.trunc(j.pendingMaterialCount) : 0,
    releasedMaterialCount: typeof j.releasedMaterialCount === 'number' ? Math.trunc(j.releasedMaterialCount) : 0,
    previousPhaseTitle: typeof j.previousPhaseTitle === 'string' ? j.previousPhaseTitle : null,
    hostActions: j.hostActions && typeof j.hostActions === 'object' ? j.hostActions as TableUi['hostActions'] : null,
    reviewUnlocked: j.reviewUnlocked === true,
    reviewPageCount: typeof j.reviewPageCount === 'number' ? Math.trunc(j.reviewPageCount) : 0,
    hintTopics: parseStringArray(j.hintTopics) ?? [],
    hintTopicStates: parseHintTopicStates(j.hintTopicStates),
    countdown: parseRoundCountdown(j.countdown),
    ...(typeof j.phaseElapsedSeconds === 'number' && Number.isFinite(j.phaseElapsedSeconds) && j.phaseElapsedSeconds >= 0
      ? { phaseElapsedSeconds: Math.trunc(j.phaseElapsedSeconds) }
      : {}),
  };
}

export interface RoundCountdownAnchor {
  transitionKey: string;
  deadlineMs: number;
}

export function roundCountdownTransitionKey(countdown: RoundCountdown | null | undefined): string | null {
  if (!countdown || countdown.status === 'Idle') return null;
  return countdown.status === 'Running'
    ? `${countdown.version}:${countdown.status}:${countdown.totalSeconds}:${countdown.targetUtc ?? ''}`
    : `${countdown.version}:${countdown.status}:${countdown.totalSeconds}:${countdown.remainingSeconds}`;
}

export function createRoundCountdownAnchor(
  countdown: RoundCountdown | null | undefined,
  receivedAtMs: number,
): RoundCountdownAnchor | null {
  if (!countdown || countdown.status !== 'Running') return null;
  const transitionKey = roundCountdownTransitionKey(countdown);
  if (!transitionKey) return null;
  return {
    transitionKey,
    deadlineMs: receivedAtMs + Math.max(0, countdown.remainingSeconds) * 1000,
  };
}

export function computeRoundCountdownRemainingSeconds(
  countdown: RoundCountdown | null | undefined,
  nowMs: number,
  anchor: RoundCountdownAnchor | null,
): number | null {
  if (!countdown || countdown.status === 'Idle') return null;
  if (countdown.status === 'Expired') return 0;
  if (countdown.status === 'Paused') return Math.max(0, countdown.remainingSeconds);
  const key = roundCountdownTransitionKey(countdown);
  if (anchor && key && anchor.transitionKey === key) {
    return Math.max(0, Math.ceil((anchor.deadlineMs - nowMs) / 1000));
  }
  return Math.max(0, countdown.remainingSeconds);
}

export type RoundCountdownWarningThreshold = '5m' | '1m' | '0m';

export interface RoundCountdownWarningState {
  fired5m: boolean;
  fired1m: boolean;
  fired0m: boolean;
}

export interface RoundCountdownWarningResult {
  nextState: RoundCountdownWarningState;
  threshold: RoundCountdownWarningThreshold | null;
  message: string | null;
  reset: boolean;
}

export function createRoundCountdownWarningState(): RoundCountdownWarningState {
  return { fired5m: false, fired1m: false, fired0m: false };
}

export function evaluateRoundCountdownWarning(
  state: RoundCountdownWarningState,
  countdown: RoundCountdown | null | undefined,
  remainingSeconds: number | null,
): RoundCountdownWarningResult {
  if (!countdown || countdown.status === 'Idle' || remainingSeconds === null) {
    return {
      nextState: createRoundCountdownWarningState(),
      threshold: null,
      message: null,
      reset: true,
    };
  }
  if (countdown.status === 'Paused') {
    return {
      nextState: state,
      threshold: null,
      message: null,
      reset: false,
    };
  }

  const nextState: RoundCountdownWarningState = { ...state };
  if (countdown.status === 'Running') {
    if (remainingSeconds > 300) nextState.fired5m = false;
    if (remainingSeconds > 60) nextState.fired1m = false;
    if (remainingSeconds > 0) nextState.fired0m = false;
  }

  let threshold: RoundCountdownWarningThreshold | null = null;
  let message: string | null = null;
  if (countdown.status === 'Expired' || remainingSeconds === 0) {
    threshold = '0m';
    message = '本环节倒计时已结束';
  } else if (remainingSeconds <= 60 && countdown.totalSeconds > 60) {
    threshold = '1m';
    message = '本环节剩余不足 1 分钟';
  } else if (remainingSeconds <= 300 && countdown.totalSeconds > 300) {
    threshold = '5m';
    message = '本环节剩余不足 5 分钟';
  }

  if (!threshold || !message) {
    return { nextState, threshold: null, message: null, reset: false };
  }

  if (threshold === '0m') {
    if (nextState.fired0m) {
      return { nextState, threshold: null, message: null, reset: false };
    }
    nextState.fired0m = true;
    return { nextState, threshold, message, reset: false };
  }
  if (threshold === '1m') {
    if (nextState.fired1m) {
      return { nextState, threshold: null, message: null, reset: false };
    }
    nextState.fired1m = true;
    return { nextState, threshold, message, reset: false };
  }
  if (nextState.fired5m) {
    return { nextState, threshold: null, message: null, reset: false };
  }
  nextState.fired5m = true;
  return { nextState, threshold, message, reset: false };
}

function parseRoundCountdown(raw: unknown): RoundCountdown | null {
  if (!isRecord(raw)) return null;
  const status = raw.status;
  if (status !== 'Idle' && status !== 'Running' && status !== 'Paused' && status !== 'Expired') {
    return null;
  }
  const totalSeconds = typeof raw.totalSeconds === 'number' && Number.isFinite(raw.totalSeconds)
    ? Math.max(0, Math.trunc(raw.totalSeconds))
    : 0;
  const remainingSeconds = typeof raw.remainingSeconds === 'number' && Number.isFinite(raw.remainingSeconds)
    ? Math.max(0, Math.trunc(raw.remainingSeconds))
    : 0;
  const version = typeof raw.version === 'number' && Number.isFinite(raw.version)
    ? Math.max(0, Math.trunc(raw.version))
    : 0;
  const targetUtc = typeof raw.targetUtc === 'string' && raw.targetUtc.trim().length > 0
    ? raw.targetUtc
    : null;
  return { status, totalSeconds, remainingSeconds, targetUtc, version };
}

function parseStringArray(raw: unknown): string[] | null {
  return Array.isArray(raw) && raw.every((value) => typeof value === 'string') ? raw : null;
}

function parseHintTopicStates(raw: unknown): HintTopicState[] {
  if (!Array.isArray(raw)) return [];
  const out: HintTopicState[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    if (
      typeof item.topicLabel === 'string' &&
      typeof item.hintLevelGiven === 'number' && Number.isSafeInteger(item.hintLevelGiven) &&
      typeof item.maxHintLevel === 'number' && Number.isSafeInteger(item.maxHintLevel) &&
      typeof item.isExhausted === 'boolean' &&
      typeof item.isSolved === 'boolean'
    ) {
      out.push({
        topicLabel: item.topicLabel,
        hintLevelGiven: item.hintLevelGiven,
        maxHintLevel: item.maxHintLevel,
        isExhausted: item.isExhausted,
        isSolved: item.isSolved,
      });
    }
  }
  return out;
}

function parseSubmissionItem(raw: unknown): TabletSubmissionItem | null {
  const options = isRecord(raw) ? parseStringArray(raw.options) : null;
  if (!isRecord(raw) || typeof raw.submissionId !== 'string' || typeof raw.title !== 'string'
    || typeof raw.submittedCount !== 'number' || !Number.isSafeInteger(raw.submittedCount)
    || typeof raw.requiredCount !== 'number' || !Number.isSafeInteger(raw.requiredCount)
    || typeof raw.allCollected !== 'boolean' || typeof raw.revealed !== 'boolean'
    || options === null) {
    return null;
  }

  let mySubmission: TabletSubmissionOwnView | null = null;
  if (raw.mySubmission !== null) {
    if (!isRecord(raw.mySubmission) || typeof raw.mySubmission.submittedAt !== 'string'
      || parseStringArray(raw.mySubmission.values) === null) {
      return null;
    }
    mySubmission = {
      values: parseStringArray(raw.mySubmission.values) ?? [],
      submittedAt: raw.mySubmission.submittedAt,
    };
  }

  const common = {
    submissionId: raw.submissionId,
    title: raw.title,
    mySubmission,
    submittedCount: raw.submittedCount,
    requiredCount: raw.requiredCount,
    allCollected: raw.allCollected,
    revealed: raw.revealed,
  };
  if (raw.kind === 'Passcode' || raw.kind === 'SecretText') {
    if (options.length !== 0 || raw.allowMultiple !== false) return null;
    return raw.kind === 'Passcode'
      ? { ...common, kind: 'Passcode', options: [], allowMultiple: false }
      : { ...common, kind: 'SecretText', options: [], allowMultiple: false };
  }
  if (raw.kind === 'SecretChoice' && typeof raw.allowMultiple === 'boolean' && options.length > 0) {
    return { ...common, kind: 'SecretChoice', options, allowMultiple: raw.allowMultiple };
  }
  return null;
}

export function parseTabletSubmissionsSnapshot(raw: unknown): TabletSubmissionsSnapshot | null {
  if (!isRecord(raw) || raw.ok !== true || typeof raw.sessionId !== 'string'
    || typeof raw.generation !== 'number' || !Number.isSafeInteger(raw.generation)
    || typeof raw.phaseId !== 'string' || typeof raw.revision !== 'number'
    || !Number.isSafeInteger(raw.revision) || !Array.isArray(raw.items)) {
    return null;
  }
  const items = raw.items.map(parseSubmissionItem);
  if (items.some((item) => item === null)) return null;
  return {
    sessionId: raw.sessionId,
    generation: raw.generation,
    phaseId: raw.phaseId,
    revision: raw.revision,
    items: items.filter((item): item is TabletSubmissionItem => item !== null),
  };
}

export function parseTabletSubmissionResponse(raw: unknown): TabletSubmissionResponse | null {
  if (!isRecord(raw) || typeof raw.ok !== 'boolean' || typeof raw.code !== 'string'
    || typeof raw.message !== 'string') {
    return null;
  }
  const item = raw.item === null || raw.item === undefined ? null : parseSubmissionItem(raw.item);
  if (raw.item !== null && raw.item !== undefined && item === null) return null;
  return { ok: raw.ok, code: raw.code, message: raw.message, item };
}

export function emptyCatalog(): Catalog {
  return {
    storyTitle: '',
    storyState: 'None',
    generation: 0,
    sessionId: null,
    roles: [],
    cards: [],
    claimedRoles: new Set<string>(),
    mine: null,
    isAdmin: false,
    devices: [],
    hasCardViews: false,
    cardViews: {},
  };
}

export function emptyRoleBook(): RoleBook {
  return {
    storyTitle: '',
    chapters: [],
  };
}

export function waitingTableUi(): TableUi {
  return {
    sessionId: '',
    contentGeneration: 0,
    phaseId: '',
    revision: 0,
    phaseTitle: '等待开局',
    phaseIndex: 0,
    phaseCount: 1,
    hint: '全员选好角色后，由管理员点击「开始这一局」。',
    phases: [],
    controls: [],
    controlsNote: '可在平板或电脑上操作',
    pendingMaterialCount: 0,
    releasedMaterialCount: 0,
    previousPhaseTitle: null,
    reviewUnlocked: false,
    reviewPageCount: 0,
  };
}
