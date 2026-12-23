import { useCallback, useMemo, useState } from 'react';
import { useAppState } from '../data/AppStateContext';
import { resolveMyAvatar, shouldUseSeatPhotos } from '../data/chatAvatar';
import { seatArtImageSource } from '../data/pageImages';
import { playSfx } from '../utils/sfx';
import type { SeatProps } from '../v3/Seat';
import { avatar, picker } from './avatars';

/** 我的座位：自己的头像、人物画，和「我的座位」弹窗要的一切。局内各屏和入座页共用。 */
export function useSeat(controls: { changePc: () => void; openSettings: () => void }) {
  const app = useAppState();
  const [open, setOpen] = useState(false);
  const { api, readerAuthorizationPending, networkImageVersion, taskIdentityEpoch, online } = app;
  const roles = app.catalog.roles;
  const at = roles.findIndex(r => r.roleId === app.myRoleId), role = roles[at] ?? app.myRole;
  const name = role?.displayName ?? '未选角色';
  // 头像按内容命名。仅复用本局本座同一凭据的请求描述，避免每次轮询/退场又请求旧座图片。
  const chosen = JSON.stringify(resolveMyAvatar(app.effectiveMeAvatar, role ?? undefined, roles, shouldUseSeatPhotos(roles)));
  const face = useMemo(() => {
    void networkImageVersion;
    void taskIdentityEpoch;
    void online;
    if (readerAuthorizationPending) return null;
    const mine = avatar({ api, ui: {} } as typeof app, JSON.parse(chosen));
    return mine.kind === 'image' ? mine.source : null;
  }, [api, chosen, readerAuthorizationPending, networkImageVersion, taskIdentityEpoch, online]);
  const artKey = readerAuthorizationPending ? null : role?.seatArtImageKey;
  const art = useMemo(() => {
    void networkImageVersion;
    void taskIdentityEpoch;
    void online;
    return seatArtImageSource(api, artKey) ?? null;
  }, [api, artKey, networkImageVersion, taskIdentityEpoch, online]);
  const close = useCallback(() => setOpen(false), []);
  const modal: SeatProps = {
    visible: open, name, face, art, faces: done => picker(app, 'me', done),
    address: app.serverAddress?.replace(/:\d+$/, '') ?? '', onClose: close,
    onChangePc: () => { close(); controls.changePc(); },
    onSettings: () => { close(); controls.openSettings(); },
    onRelease: () => {
      app.setReleasedNotice(`已退回选角界面 · ${at + 1 || 1} 号座现可重新认领`, app.myRoleId);
      close();
      void app.release();
    },
  };
  return { name, face, modal, open: () => { playSfx('tap'); setOpen(true); } };
}
