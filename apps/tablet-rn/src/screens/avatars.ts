import { Image } from 'react-native';
import { publicHostModelLabel } from '../../../hostModelName';
import type { useAppState } from '../data/AppStateContext';
import { listBuiltinAvatarOptions, type AvatarChoice, type AvatarTarget, type ResolvedAvatar } from '../data/chatAvatar';
import { findMbtiAvatar, MBTI_AVATARS } from '../data/mbtiAvatars';
import { avatarImageSource, seatImageSource } from '../data/pageImages';
import { inferModelVendor } from '../v2-pages/icons';
import type { ChatAvatarSource } from '../v2-pages/kitExtra';
import type { FaceOption, FacesProps } from '../v3/Faces';

type Session = ReturnType<typeof useAppState>;

export function asset(value: number | { uri?: string; headers?: Record<string, string> } | null | undefined) {
  return (typeof value === 'number' ? Image.resolveAssetSource(value) : value) ?? null;
}

export function avatar(app: Session, value: ResolvedAvatar): ChatAvatarSource {
  if (value.kind === 'codex') return { kind: 'model', vendor: inferModelVendor(app.ui.hostModelLabel) };
  if (value.kind === 'nameplate') return { kind: 'initials', name: value.label };
  const entry = value.kind === 'mbti' ? findMbtiAvatar(value.id) : undefined;
  const fallbackName = value.kind === 'mbti' ? entry?.label ?? value.id : value.fallbackLabel;
  const source = asset(value.kind === 'mbti' ? entry?.source : value.kind === 'localPhoto' ? { uri: value.uri } :
    value.kind === 'remotePhoto' ? avatarImageSource(app.api, value.sha256) : seatImageSource(app.api, value.key));
  return source ? { kind: 'image', source, fallbackName } : { kind: 'initials', name: fallbackName };
}

export function picker(app: Session, target: AvatarTarget, close: () => void): FacesProps {
  const builtins = listBuiltinAvatarOptions({ target, roles: app.catalog.roles, generation: app.catalog.generation,
    myRoleId: app.catalog.mine ?? app.myRoleId, sessionId: app.catalog.sessionId });
  const selected = target === 'me' ? app.effectiveMeAvatar : app.effectiveHostAvatar;
  const selectedId = selected.kind === 'role' ? 'role:' + selected.roleId :
    selected.kind === 'mbti' ? selected.id : selected.kind === 'codex' ? 'codex' : '';
  const pick = (choice?: AvatarChoice) => {
    if (choice && !app.avatarBusy) void app.selectAvatarChoice(target, choice).then(ok => { if (ok) close(); });
  };
  return {
    visible: true, target, selectedId, busy: app.avatarBusy, error: app.avatarError,
    modelLabel: publicHostModelLabel(app.ui.hostModelLabel) ?? undefined,
    featured: builtins.map(({ id, label, avatar: option }): FaceOption => ({ id, label, ...avatar(app, option) })),
    mbti: MBTI_AVATARS.map(row => ({ id: row.id, label: row.label, kind: 'image', source: asset(row.source) })),
    onSelect: id => pick(findMbtiAvatar(id) ? { kind: 'mbti', id } : builtins.find(x => x.id === id)?.choice),
    onPickPhoto: () => { void app.pickAvatarFromLibrary(target).then(ok => { if (ok) close(); }); },
    onReset: () => { void app.resetAvatar(target).then(ok => { if (ok) close(); }); },
    onClose: close,
  };
}
