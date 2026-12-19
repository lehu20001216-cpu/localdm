import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import type { TabletApi } from './api';
import {
  type AvatarChoice,
  type AvatarTarget,
  type AvatarValidationContext,
  normalizeAvatarChoice,
  toRemoteAvatarToken,
} from './chatAvatar';
import { isKnownMbtiAvatarId } from './mbtiAvatars';
import { getPref, removePref, setPref } from './storage';

const ME_AVATAR_PREF = 'localdm.chatAvatar.me';
const HOST_AVATAR_PREF = 'localdm.chatAvatar.host';

export function avatarPrefKey(target: AvatarTarget): string {
  return target === 'me' ? ME_AVATAR_PREF : HOST_AVATAR_PREF;
}

export function parseStoredAvatarChoice(raw: string | null): AvatarChoice {
  if (!raw) return { kind: 'default' };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return { kind: 'default' };
    switch (parsed.kind) {
      case 'default':
        return { kind: 'default' };
      case 'codex':
        return { kind: 'codex' };
      case 'mbti':
        if (typeof parsed.id === 'string' && isKnownMbtiAvatarId(parsed.id)) {
          return { kind: 'mbti', id: parsed.id };
        }
        return { kind: 'default' };
      case 'role':
        if (typeof parsed.roleId === 'string' && typeof parsed.generation === 'number') {
          return {
            kind: 'role',
            roleId: parsed.roleId,
            sessionId: typeof parsed.sessionId === 'string' ? parsed.sessionId : null,
            generation: parsed.generation,
            ownerRoleId: typeof parsed.ownerRoleId === 'string' ? parsed.ownerRoleId : null,
          };
        }
        return { kind: 'default' };
      case 'photo':
        if (typeof parsed.localUri === 'string' && parsed.localUri.trim().length > 0) {
          return {
            kind: 'photo',
            localUri: parsed.localUri,
            sha256: typeof parsed.sha256 === 'string' ? parsed.sha256 : null,
          };
        }
        return { kind: 'default' };
      default:
        return { kind: 'default' };
    }
  } catch {
    return { kind: 'default' };
  }
}

export async function loadStoredAvatarChoice(target: AvatarTarget): Promise<AvatarChoice> {
  const raw = await getPref(avatarPrefKey(target));
  const choice = parseStoredAvatarChoice(raw);
  if (choice.kind === 'photo' && Platform.OS !== 'web') {
    try {
      // iOS 重装或重签后应用容器路径会变，只认文件名，目录按当前容器重算。
      const name = choice.localUri.split('/').pop() ?? '';
      const file = new File(new Directory(Paths.document, 'avatars'), name);
      if (!file.exists) {
        await removePref(avatarPrefKey(target));
        return { kind: 'default' };
      }
      return { ...choice, localUri: file.uri };
    } catch {
      return { kind: 'default' };
    }
  }
  return choice;
}

export async function saveStoredAvatarChoice(target: AvatarTarget, choice: AvatarChoice): Promise<void> {
  if (choice.kind === 'default') {
    await removePref(avatarPrefKey(target));
    return;
  }
  await setPref(avatarPrefKey(target), JSON.stringify(choice));
}

export function clearLocalAvatarCache(): void {
  if (Platform.OS === 'web') return;
  try {
    const folder = new Directory(Paths.document, 'avatars');
    if (folder.exists) folder.delete();
  } catch {
    // 清理失败不影响恢复默认流程。
  }
}

export function deleteLocalPhotoIfUnused(
  uri: string | null | undefined,
  otherChoice?: AvatarChoice | null,
): void {
  if (!uri || Platform.OS === 'web') return;
  if (otherChoice?.kind === 'photo' && otherChoice.localUri === uri) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // 切换已完成，清理旧文件失败不影响正常使用。
  }
}

export async function readPhotoBytes(uri: string): Promise<Uint8Array> {
  if (Platform.OS !== 'web') {
    try {
      const file = new File(uri);
      if (file.exists) {
        return await file.bytes();
      }
    } catch {
      // fallback to fetch
    }
  }
  const response = await fetch(uri);
  const buf = await response.arrayBuffer();
  return new Uint8Array(buf);
}

export async function pickAndPersistAvatarPhoto(target: AvatarTarget): Promise<
  | { status: 'cancelled' }
  | { status: 'error'; message: string }
  | { status: 'picked'; localUri: string }
> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    return { status: 'error', message: '请允许读取照片图库后再选择头像' };
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 0.9,
  });
  if (result.canceled || !result.assets[0]) {
    return { status: 'cancelled' };
  }
  const asset = result.assets[0];
  if (Platform.OS === 'web') {
    return { status: 'picked', localUri: asset.uri };
  }
  const extension =
    asset.fileName?.match(/\.([a-zA-Z0-9]+)$/)?.[1]?.toLowerCase() ??
    asset.uri.match(/\.([a-zA-Z0-9]+)(?:$|\?)/)?.[1]?.toLowerCase() ??
    'jpg';
  const folder = new Directory(Paths.document, 'avatars');
  folder.create({ idempotent: true, intermediates: true });
  const destination = new File(folder, `avatar-${target}-${Crypto.randomUUID()}.${extension}`);
  await new File(asset.uri).copy(destination);
  return { status: 'picked', localUri: destination.uri };
}

export async function uploadAvatarChoice(
  api: TabletApi,
  choice: AvatarChoice,
): Promise<
  | { ok: true; sha256?: string | null; legacyUnsupported?: boolean }
  | { ok: false; message: string }
> {
  try {
    if (choice.kind === 'default') {
      const res = await api.setAvatarBuiltin('default');
      if (res.status === 404) return { ok: true, legacyUnsupported: true };
      if (res.status < 200 || res.status >= 300) {
        return { ok: false, message: '恢复默认头像失败，请重试' };
      }
      return { ok: true };
    }
    if (choice.kind === 'codex') {
      const res = await api.setAvatarBuiltin('codex');
      if (res.status === 404) return { ok: true, legacyUnsupported: true };
      if (res.status < 200 || res.status >= 300) {
        return { ok: false, message: '头像同步失败，请重试' };
      }
      return { ok: true };
    }
    if (choice.kind === 'mbti') {
      const res = await api.setAvatarBuiltin('mbti', undefined, choice.id);
      if (res.status === 404) return { ok: true, legacyUnsupported: true };
      if (res.status < 200 || res.status >= 300) {
        return { ok: false, message: '头像同步失败，请重试' };
      }
      return { ok: true };
    }
    if (choice.kind === 'role') {
      const res = await api.setAvatarBuiltin('role', choice.roleId);
      if (res.status === 404) return { ok: true, legacyUnsupported: true };
      if (res.status < 200 || res.status >= 300) {
        return { ok: false, message: '头像同步失败，请重试' };
      }
      return { ok: true };
    }

    const bytes = await readPhotoBytes(choice.localUri);
    const res = await api.uploadAvatarPhoto(bytes);
    if (res.status === 404) return { ok: true, legacyUnsupported: true };
    if (res.status === 413) {
      return { ok: false, message: '图片太大，请换一张小一点的照片重试' };
    }
    if (res.status === 400) {
      return { ok: false, message: '这张图片无法使用，请换一张重试' };
    }
    if (res.status < 200 || res.status >= 300) {
      return { ok: false, message: '头像上传失败，请重试' };
    }
    let sha256: string | null = choice.sha256 ?? null;
    try {
      const text = await res.text();
      if (text) {
        const json = JSON.parse(text) as { avatar?: unknown };
        if (typeof json.avatar === 'string' && /^[0-9a-f]{64}$/.test(json.avatar)) {
          sha256 = json.avatar;
        }
      }
    } catch {
      // ignore parse error
    }
    return { ok: true, sha256 };
  } catch {
    return { ok: false, message: '头像上传失败，请重试' };
  }
}

export function shouldHealMyAvatar(params: {
  online: boolean;
  myRoleId: string | null;
  meChoice: AvatarChoice;
  catalogAvatars?: Readonly<Record<string, string>>;
  ctx: AvatarValidationContext;
}): boolean {
  if (!params.online || !params.myRoleId) return false;
  const normalized = normalizeAvatarChoice(params.meChoice, params.ctx);
  const localToken = toRemoteAvatarToken(normalized);
  const remoteToken = params.catalogAvatars?.[params.myRoleId] ?? null;
  if (normalized.kind === 'photo' && !localToken) {
    return true;
  }
  return localToken !== remoteToken;
}
