import type { ChatMessageBlock, PrivateMessage, PublicMessage, Role } from './models';
import { isKnownMbtiAvatarId } from './mbtiAvatars';

export const ALL_SPEAKER_LABEL = '全体';

export type AvatarTarget = 'me' | 'host';

export type AvatarChoice =
  | { kind: 'default' }
  | { kind: 'codex' }
  | { kind: 'mbti'; id: string }
  | {
      kind: 'role';
      roleId: string;
      sessionId: string | null;
      generation: number;
      ownerRoleId?: string | null;
    }
  | {
      kind: 'photo';
      localUri: string;
      sha256?: string | null;
    };

export type ResolvedAvatar =
  | { kind: 'codex' }
  | { kind: 'mbti'; id: string }
  | { kind: 'seatImage'; key: string; fallbackLabel: string }
  | { kind: 'remotePhoto'; sha256: string; fallbackLabel: string }
  | { kind: 'localPhoto'; uri: string; fallbackLabel: string }
  | { kind: 'nameplate'; label: string };

export interface AvatarValidationContext {
  target: AvatarTarget;
  sessionId: string | null;
  generation: number;
  myRoleId: string | null;
  roles: readonly Role[];
  useSeatPhotos: boolean;
}

export function shouldUseSeatPhotos(roles: readonly Role[]): boolean {
  return roles.length > 0 && roles.every((r) => Boolean(r.seatImage));
}

export function isAvatarChoiceValid(
  choice: AvatarChoice | null | undefined,
  ctx: AvatarValidationContext,
): boolean {
  if (!choice) return false;
  switch (choice.kind) {
    case 'default':
    case 'codex':
      return true;
    case 'mbti':
      return isKnownMbtiAvatarId(choice.id);
    case 'photo':
      return typeof choice.localUri === 'string' && choice.localUri.trim().length > 0;
    case 'role': {
      if (choice.sessionId !== ctx.sessionId || choice.generation !== ctx.generation) {
        return false;
      }
      if (ctx.target === 'me') {
        if (!ctx.myRoleId || choice.ownerRoleId !== ctx.myRoleId) {
          return false;
        }
      }
      if (!ctx.useSeatPhotos) {
        return false;
      }
      return ctx.roles.some((r) => r.roleId === choice.roleId && Boolean(r.seatImage));
    }
    default:
      return false;
  }
}

export function normalizeAvatarChoice(
  choice: AvatarChoice | null | undefined,
  ctx: AvatarValidationContext,
): AvatarChoice {
  return isAvatarChoiceValid(choice, ctx) ? choice! : { kind: 'default' };
}

export function avatarChoiceEquals(a: AvatarChoice, b: AvatarChoice): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'default':
    case 'codex':
      return true;
    case 'mbti':
      return b.kind === 'mbti' && a.id === b.id;
    case 'role':
      return (
        b.kind === 'role' &&
        a.roleId === b.roleId &&
        a.sessionId === b.sessionId &&
        a.generation === b.generation &&
        (a.ownerRoleId ?? null) === (b.ownerRoleId ?? null)
      );
    case 'photo':
      return (
        b.kind === 'photo' &&
        a.localUri === b.localUri &&
        (a.sha256 ?? null) === (b.sha256 ?? null)
      );
  }
}

export function toRemoteAvatarToken(choice: AvatarChoice): string | null {
  switch (choice.kind) {
    case 'default':
      return null;
    case 'codex':
      return 'codex';
    case 'mbti':
      return `mbti:${choice.id}`;
    case 'role':
      return `role:${choice.roleId}`;
    case 'photo':
      return choice.sha256 ?? null;
  }
}

export interface BuiltinAvatarOption {
  id: string;
  label: string;
  choice: AvatarChoice;
  avatar: ResolvedAvatar;
}

export function listBuiltinAvatarOptions(ctx: {
  target: AvatarTarget;
  sessionId: string | null;
  generation: number;
  myRoleId: string | null;
  roles: readonly Role[];
}): BuiltinAvatarOption[] {
  const options: BuiltinAvatarOption[] = [
    {
      id: 'codex',
      label: 'Codex',
      choice: { kind: 'codex' },
      avatar: { kind: 'codex' },
    },
  ];
  for (const role of ctx.roles) {
    if (!role.seatImage) continue;
    options.push({
      id: `role:${role.roleId}`,
      label: role.displayName,
      choice: {
        kind: 'role',
        roleId: role.roleId,
        sessionId: ctx.sessionId,
        generation: ctx.generation,
        ...(ctx.target === 'me' ? { ownerRoleId: ctx.myRoleId } : {}),
      },
      avatar: {
        kind: 'seatImage',
        key: role.seatImage,
        fallbackLabel: role.displayName,
      },
    });
  }
  return options;
}

export function resolveHostAvatar(
  hostChoice: AvatarChoice | null | undefined,
  roles: readonly Role[],
  useSeatPhotos: boolean,
): ResolvedAvatar {
  if (hostChoice?.kind === 'mbti' && isKnownMbtiAvatarId(hostChoice.id)) {
    return { kind: 'mbti', id: hostChoice.id };
  }
  if (hostChoice?.kind === 'photo' && hostChoice.localUri) {
    return { kind: 'localPhoto', uri: hostChoice.localUri, fallbackLabel: '主持' };
  }
  if (hostChoice?.kind === 'role' && useSeatPhotos) {
    const target = roles.find((r) => r.roleId === hostChoice.roleId);
    if (target?.seatImage) {
      return { kind: 'seatImage', key: target.seatImage, fallbackLabel: target.displayName };
    }
  }
  return { kind: 'codex' };
}

export function resolveMyAvatar(
  meChoice: AvatarChoice | null | undefined,
  myRole: Role | undefined,
  roles: readonly Role[],
  useSeatPhotos: boolean,
): ResolvedAvatar {
  const myLabel = myRole?.displayName || '我';
  if (meChoice?.kind === 'codex') {
    return { kind: 'codex' };
  }
  if (meChoice?.kind === 'mbti' && isKnownMbtiAvatarId(meChoice.id)) {
    return { kind: 'mbti', id: meChoice.id };
  }
  if (meChoice?.kind === 'photo' && meChoice.localUri) {
    return { kind: 'localPhoto', uri: meChoice.localUri, fallbackLabel: myLabel };
  }
  if (meChoice?.kind === 'role' && useSeatPhotos) {
    const target = roles.find((r) => r.roleId === meChoice.roleId);
    if (target?.seatImage) {
      return { kind: 'seatImage', key: target.seatImage, fallbackLabel: target.displayName };
    }
  }
  if (useSeatPhotos && myRole?.seatImage) {
    return { kind: 'seatImage', key: myRole.seatImage, fallbackLabel: myLabel };
  }
  return { kind: 'nameplate', label: myLabel };
}

export function resolvePeerAvatar(params: {
  roleId?: string | null;
  speakerName?: string | null;
  isAll?: boolean;
  roles: readonly Role[];
  catalogAvatars?: Readonly<Record<string, string>>;
  useSeatPhotos: boolean;
}): ResolvedAvatar {
  const { roleId, speakerName, isAll, roles, catalogAvatars, useSeatPhotos } = params;
  if (isAll) {
    return { kind: 'nameplate', label: ALL_SPEAKER_LABEL };
  }
  const role = roleId ? roles.find((r) => r.roleId === roleId) : undefined;
  const fallbackLabel = role?.displayName || speakerName || '?';
  const token = roleId ? catalogAvatars?.[roleId] : undefined;
  if (token === 'codex') {
    return { kind: 'codex' };
  }
  if (token && token.startsWith('mbti:')) {
    const id = token.slice(5);
    if (isKnownMbtiAvatarId(id)) {
      return { kind: 'mbti', id };
    }
  }
  if (token && token.startsWith('role:')) {
    const targetId = token.slice(5);
    const targetRole = roles.find((r) => r.roleId === targetId);
    if (useSeatPhotos && targetRole?.seatImage) {
      return {
        kind: 'seatImage',
        key: targetRole.seatImage,
        fallbackLabel: targetRole.displayName,
      };
    }
  }
  if (token && /^[0-9a-f]{64}$/.test(token)) {
    return { kind: 'remotePhoto', sha256: token, fallbackLabel };
  }
  if (useSeatPhotos && role?.seatImage) {
    return { kind: 'seatImage', key: role.seatImage, fallbackLabel };
  }
  return { kind: 'nameplate', label: fallbackLabel };
}

export type PublicSpeakerSide = 'host' | 'me' | 'peer' | 'peer-anonymous' | 'system';

export interface ResolvedPublicSpeaker {
  side: PublicSpeakerSide;
  roleId: string | null;
  isAll: boolean;
  speakerName: string | null;
  groupKey: string | null;
  displayText: string;
  displayBlocks?: ChatMessageBlock[];
}

function stripLeadingPrefixFromText(text: string, prefixName: string): string {
  const tag = `【${prefixName}】`;
  return text.startsWith(tag) ? text.slice(tag.length) : text;
}

function stripLeadingPrefixFromBlocks(
  blocks: readonly ChatMessageBlock[] | undefined,
  prefixName: string,
): ChatMessageBlock[] | undefined {
  if (!blocks || blocks.length === 0) return blocks ? [...blocks] : undefined;
  const tag = `【${prefixName}】`;
  let stripped = false;
  return blocks.map((block) => {
    if (!stripped && block.kind === 'text') {
      stripped = true;
      if (block.text.startsWith(tag)) {
        return { ...block, text: block.text.slice(tag.length) };
      }
    }
    return block;
  });
}

function extractLeadingBracketName(message: PublicMessage): string | null {
  const textMatch = message.text.match(/^【([^【】]+)】/);
  if (textMatch) return textMatch[1] ?? null;
  if (message.blocks && message.blocks.length > 0) {
    const firstText = message.blocks.find((b) => b.kind === 'text');
    if (firstText && firstText.kind === 'text') {
      const blockMatch = firstText.text.match(/^【([^【】]+)】/);
      if (blockMatch) return blockMatch[1] ?? null;
    }
  }
  return null;
}

export function resolvePublicSpeaker(
  message: PublicMessage,
  ctx: {
    roles: readonly Role[];
    mine: string | null;
    online: boolean;
  },
): ResolvedPublicSpeaker {
  if (message.kind === 'FlowEvent' || message.author === 'System') {
    return {
      side: 'system',
      roleId: null,
      isAll: false,
      speakerName: null,
      groupKey: null,
      displayText: message.text,
      displayBlocks: message.blocks,
    };
  }

  if (message.author === 'Host') {
    return {
      side: 'host',
      roleId: null,
      isAll: false,
      speakerName: '主持人',
      groupKey: 'host',
      displayText: message.text,
      displayBlocks: message.blocks,
    };
  }

  // 非 Player 且非 Host/System（兼容旧消息或演示里自带角色名作者）
  if (message.author !== 'Player') {
    if (message.speakerRoleId) {
      const role = ctx.roles.find((r) => r.roleId === message.speakerRoleId);
      const isMe = Boolean(ctx.mine && message.speakerRoleId === ctx.mine);
      const name = message.speakerName ?? role?.displayName ?? message.author;
      return {
        side: isMe ? 'me' : 'peer',
        roleId: message.speakerRoleId,
        isAll: false,
        speakerName: name,
        groupKey: isMe ? `me:${message.speakerRoleId}` : `peer:${message.speakerRoleId}`,
        displayText: message.text,
        displayBlocks: message.blocks,
      };
    }
    const speakerName = message.speakerName ?? message.author;
    return {
      side: 'peer',
      roleId: null,
      isAll: false,
      speakerName,
      groupKey: `peer-name:${speakerName}`,
      displayText: message.text,
      displayBlocks: message.blocks,
    };
  }

  // message.author === 'Player'
  if (message.speakerRoleId) {
    const role = ctx.roles.find((r) => r.roleId === message.speakerRoleId);
    const name = message.speakerName ?? role?.displayName ?? null;
    const prefix = extractLeadingBracketName(message);
    const shouldStrip = Boolean(prefix && (prefix === name || prefix === ALL_SPEAKER_LABEL));
    const displayText = shouldStrip && prefix ? stripLeadingPrefixFromText(message.text, prefix) : message.text;
    const displayBlocks = shouldStrip && prefix
      ? stripLeadingPrefixFromBlocks(message.blocks, prefix)
      : message.blocks;

    if (ctx.mine && message.speakerRoleId === ctx.mine) {
      return {
        side: 'me',
        roleId: message.speakerRoleId,
        isAll: false,
        speakerName: name,
        groupKey: `me:${message.speakerRoleId}`,
        displayText,
        displayBlocks,
      };
    }
    return {
      side: 'peer',
      roleId: message.speakerRoleId,
      isAll: false,
      speakerName: name,
      groupKey: `peer:${message.speakerRoleId}`,
      displayText,
      displayBlocks,
    };
  }

  const prefixName = extractLeadingBracketName(message);
  if (prefixName === ALL_SPEAKER_LABEL) {
    return {
      side: 'peer',
      roleId: null,
      isAll: true,
      speakerName: ALL_SPEAKER_LABEL,
      groupKey: 'all',
      displayText: stripLeadingPrefixFromText(message.text, ALL_SPEAKER_LABEL),
      displayBlocks: stripLeadingPrefixFromBlocks(message.blocks, ALL_SPEAKER_LABEL),
    };
  }

  if (prefixName) {
    const matches = ctx.roles.filter((r) => r.displayName === prefixName);
    if (matches.length === 1) {
      const matched = matches[0]!;
      const displayText = stripLeadingPrefixFromText(message.text, prefixName);
      const displayBlocks = stripLeadingPrefixFromBlocks(message.blocks, prefixName);
      if (ctx.mine && matched.roleId === ctx.mine) {
        return {
          side: 'me',
          roleId: matched.roleId,
          isAll: false,
          speakerName: matched.displayName,
          groupKey: `me:${matched.roleId}`,
          displayText,
          displayBlocks,
        };
      }
      return {
        side: 'peer',
        roleId: matched.roleId,
        isAll: false,
        speakerName: matched.displayName,
        groupKey: `peer:${matched.roleId}`,
        displayText,
        displayBlocks,
      };
    }
  }

  // 演示里带 isPeer 或 speakerSeat 的旧格式消息
  if (message.isPeer || message.speakerSeat !== undefined) {
    const name = message.speakerName ?? null;
    return {
      side: 'peer',
      roleId: null,
      isAll: false,
      speakerName: name,
      groupKey: name ? `peer-name:${name}` : `peer-seat:${message.speakerSeat ?? 'x'}`,
      displayText: message.text,
      displayBlocks: message.blocks,
    };
  }

  // 认不出：本机待发或未连电脑（演示）放右边，已连电脑放左边且不带头像和名字
  if (message.pending || !ctx.online) {
    return {
      side: 'me',
      roleId: ctx.mine,
      isAll: false,
      speakerName: null,
      groupKey: `me:${ctx.mine ?? ''}`,
      displayText: message.text,
      displayBlocks: message.blocks,
    };
  }

  return {
    side: 'peer-anonymous',
    roleId: null,
    isAll: false,
    speakerName: null,
    groupKey: 'anon',
    displayText: message.text,
    displayBlocks: message.blocks,
  };
}

export interface PublicMessagePresentation {
  message: PublicMessage;
  speaker: ResolvedPublicSpeaker;
  showHeader: boolean;
}

export function buildPublicMessagePresentations(
  messages: readonly PublicMessage[],
  ctx: {
    roles: readonly Role[];
    mine: string | null;
    online: boolean;
  },
): PublicMessagePresentation[] {
  let prevGroupKey: string | null = null;
  return messages.map((message) => {
    const speaker = resolvePublicSpeaker(message, ctx);
    if (speaker.side === 'system' || speaker.groupKey === null) {
      prevGroupKey = null;
      return { message, speaker, showHeader: true };
    }
    const showHeader = speaker.groupKey !== prevGroupKey;
    prevGroupKey = speaker.groupKey;
    return { message, speaker, showHeader };
  });
}

export function computeWhisperShowHeaders(messages: readonly PrivateMessage[]): boolean[] {
  let prevRole: 'user' | 'assistant' | null = null;
  return messages.map((m) => {
    const show = m.role !== prevRole;
    prevRole = m.role;
    return show;
  });
}
