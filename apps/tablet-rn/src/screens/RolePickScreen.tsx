import * as Haptics from 'expo-haptics';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useAppState } from '../data/AppStateContext';
import { resolveImageSource } from '../data/fakeAssets';
import { friction } from '../data/friction';
import { adminCaption, seatTakeoverToken } from '../data/models';
import * as images from '../data/pageImages';
import { dur } from '../theme/design';
import { playSfx } from '../utils/sfx';
import { PickView, type PickRole, type PickViewProps } from '../v2/PickView';
import { ReadingSettingsModal } from '../v2-pages/ReadingSettingsModal';
import { RoleSeatModal } from '../v2-pages/RoleSeatModal';
import { useTabletControls } from './useTabletControls';
import { V2Screen } from './V2Screen';

const holdMs = dur('sF.holdClaim');

export function RolePickScreen() {
  const app = useAppState();
  const controls = useTabletControls();
  const [picked, setPicked] = useState<string | null>(null);
  const settings = controls.settings.visible;
  const [mySeat, setMySeat] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const request = useRef(false);
  const held = useRef<string | null>(null);
  const mounted = useRef(false);
  const { roles, claimedRoles, devices, sessionId, generation } = app.catalog;
  const { api, online, releasedSeatNotice, releasedRoleId } = app;
  const waiting = app.stage === 'pickRole' && app.waitingForSeats;
  const admitted = waiting || app.stage === 'inGame' || app.stage === 'downloading';
  const selected = roles.find(r => r.roleId === (admitted ? app.myRoleId : picked ?? releasedRoleId))
    ?? roles.find(r => app.ownsOrFree(r.roleId)) ?? roles[0];
  const selectedId = selected?.roleId ?? null;
  const offer = !admitted && online && !releasedSeatNotice && selectedId
    ? seatTakeoverToken(app.catalog, selectedId) : null;
  const selectedLocked = !admitted && online && !releasedSeatNotice && !!selectedId
    && !app.ownsOrFree(selectedId) && !offer;
  const [nowMs, setNowMs] = useState(() => Date.now());
  const syncedAtRef = useRef<{ devices: typeof devices; at: number }>({ devices, at: Date.now() });
  if (syncedAtRef.current.devices !== devices) {
    syncedAtRef.current = { devices, at: Date.now() };
  }
  useEffect(() => {
    if (!selectedLocked) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [selectedLocked]);

  // 接管框由 PickView 自己保管。座位不变但授权换代时也必须关闭旧确认，
  // 不能让用户对旧授权的点击落到新授权上，或把凭据写进组件键。
  const [prompt, setPrompt] = useState({ api, offer, online, sessionId, generation, id: 0 });
  if (prompt.api !== api || prompt.offer !== offer || prompt.online !== online ||
      prompt.sessionId !== sessionId || prompt.generation !== generation) {
    setPrompt({ api, offer, online, sessionId, generation, id: prompt.id + 1 });
  }
  const stop = useCallback(() => {
    held.current = null;
    app.stopSeatHold();
  }, [app]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; stop(); };
  }, [stop]);
  useEffect(() => {
    if (releasedRoleId) setPicked(releasedRoleId);
    if (!admitted) setMySeat(false);
  }, [releasedRoleId, admitted]);
  useEffect(() => {
    if (!online || settings || mySeat || admitted || releasedSeatNotice ||
        (held.current && held.current !== selectedId)) stop();
  }, [online, settings, mySeat, admitted, releasedSeatNotice, selectedId, stop]);

  function choose(id: string) {
    if (request.current || app.claiming || admitted || !roles.some(r => r.roleId === id)) return;
    stop();
    setError('');
    if (app.releasedSeatNotice) app.setReleasedNotice(null);
    setPicked(id);
    playSfx('tap');
  }

  function begin(id: string) {
    if (held.current || request.current || app.claiming || app.stage !== 'pickRole' ||
        !app.online || app.api !== api || app.releasedSeatNotice || id !== selectedId ||
        !app.ownsOrFree(id) || settings || mySeat) return;
    setError('');
    held.current = id;
    playSfx('down');
    app.startSeatHold(id);
  }

  async function submit(id: string, takeover?: string) {
    const current = () => api === app.api && sessionId === app.catalog.sessionId &&
      generation === app.catalog.generation;
    if (request.current || app.claiming) return;
    if (settings || mySeat) {
      stop();
      return;
    }
    if (!app.online) {
      stop();
      setError('当前离线，请连上电脑后再认领角色');
      return;
    }
    if (!current() || app.stage !== 'pickRole') {
      stop();
      setError('房间状态已变化，请重新确认');
      return;
    }
    if (app.releasedSeatNotice) {
      stop();
      setError('请先确认退回提示后再重新认领');
      return;
    }
    if (!selected || id !== selectedId) {
      stop();
      setError('当前选中角色已变化，请重新确认');
      return;
    }
    if (takeover !== undefined) {
      if (takeover !== seatTakeoverToken(app.catalog, id)) {
        stop();
        setError('接管请求已失效，请重新查看座位状态');
        return;
      }
    } else if (!app.ownsOrFree(id)) {
      stop();
      setError('「' + selected.displayName + '」已被其他平板认领');
      return;
    }
    friction.tap('claim', true);
    request.current = true;
    held.current = null;
    setPending(true);
    setError('');
    try {
      const result = await (takeover ? app.claim(id, takeover) : app.claim(id));
      if (!current()) return;
      if (result || app.myRoleId !== id) {
        if (mounted.current) setError('「' + selected.displayName + '」' + (result || '没选上，请再点一次'));
        return;
      }
      playSfx('done');
      if (Platform.OS !== 'web') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)?.catch(() => {});
      }
    } catch {
      if (current() && mounted.current) setError('没连上电脑，请再点一次');
    } finally {
      if (api === app.api) stop();
      request.current = false;
      if (mounted.current) setPending(false);
    }
  }

  const joined = roles.filter(r => claimedRoles.has(r.roleId)).length;
  const phase: PickViewProps['phase'] = pending || app.claiming ? 'claiming'
    : waiting ? joined > 0 && joined === roles.length ? 'full' : 'joined'
    : app.stage === 'inGame' ? 'preparing' : 'pick';
  const allFaces = roles.every(r => !!r.seatImage);
  const elapsedSinceSync = Math.max(0, Math.floor((nowMs - syncedAtRef.current.at) / 1000));
  const seats: PickRole[] = roles.map(role => {
    const id = role.roleId;
    const page = role.publicImageUrl && online
      ? resolveImageSource(images.roleIntroImageSource(app, id, role.publicImageUrl)) : null;
    const canTake = !admitted && online && !releasedSeatNotice && !!seatTakeoverToken(app.catalog, id);
    const ownerDevice = devices?.find(d => d.roleId ? d.roleId === id : d.roleName === role.displayName);
    const ownerLabel = ownerDevice?.label || '已被认领';
    const state: PickRole['state'] = canTake ? 'takeover' : app.ownsOrFree(id) ? 'free' : 'taken';
    let owner = ownerLabel;
    if (state === 'taken') {
      const hasCountdown = typeof ownerDevice?.takeoverAvailableInSeconds === 'number'
        && Number.isFinite(ownerDevice.takeoverAvailableInSeconds);
      const hasLastSeen = typeof ownerDevice?.lastSeenSecondsAgo === 'number'
        && Number.isFinite(ownerDevice.lastSeenSecondsAgo);
      if (hasCountdown) {
        const remaining = Math.max(0, Math.trunc(ownerDevice.takeoverAvailableInSeconds!) - elapsedSinceSync);
        const seenAgo = hasLastSeen
          ? Math.max(0, Math.trunc(ownerDevice.lastSeenSecondsAgo!) + elapsedSinceSync)
          : null;
        const seenText = seenAgo === null ? '' : seenAgo <= 0 ? '（刚刚在线）' : `（${seenAgo}秒前在线）`;
        const countdownText = remaining > 0
          ? `约 ${remaining} 秒后可接管 · 可请主持人释放座位`
          : '即将可接管 · 可请主持人释放座位';
        owner = `${ownerLabel}${seenText}\n${countdownText}`;
      } else {
        owner = `${ownerLabel}\n可请主持人释放座位`;
      }
    }
    return {
      id, name: role.displayName, intro: role.publicDescription ?? '',
      face: allFaces && role.seatImage ? images.seatImageSource(api, role.seatImage) ?? null : null,
      art: 'seatArtImageKey' in role && typeof role.seatArtImageKey === 'string' &&
        'seatArtImageSource' in images && typeof images.seatArtImageSource === 'function'
        ? images.seatArtImageSource(api, role.seatArtImageKey) : null,
      page: typeof page === 'number' ? null : page,
      state,
      owner,
    };
  });

  const mySeatNumber = Math.max(1, roles.findIndex(r => r.roleId === app.myRoleId) + 1);
  const myRole = roles.find(r => r.roleId === app.myRoleId);
  const myRoleName = myRole?.displayName ?? '未选角色';
  const myFace = allFaces && myRole?.seatImage ? myRole.seatImage : null;
  const myAvatar = useMemo(() => {
    void app.networkImageVersion;
    void app.taskIdentityEpoch;
    void online;
    return myFace ? images.seatImageSource(api, myFace) ?? null : null;
  }, [api, myFace, app.networkImageVersion, app.taskIdentityEpoch, online]);

  return (
    <V2Screen>
      <PickView key={prompt.id} title={app.catalog.storyTitle} roles={seats}
        selectedId={selectedId} onSelect={choose} phase={phase} joined={joined} admins={adminCaption(app.ui)}
        holdMs={holdMs} onHoldStart={begin}
        onHoldCancel={() => { if (held.current) friction.tap('claim', false); stop(); }}
        onClaim={id => void submit(id)}
        onTakeover={id => {
          if (!offer) {
            setError('接管请求已失效，请重新查看座位状态');
            return;
          }
          void submit(id, offer);
        }}
        onContinue={() => { playSfx('tap'); void app.continueFromSeats(); }}
        error={error} onDismissError={() => setError('')}
        released={releasedSeatNotice ?? undefined}
        onPickAgain={() => { setPicked(selectedId); app.setReleasedNotice(null); }}
        offline={!online && api ? app.linkFailureText : undefined}
        onRetry={() => { playSfx('tap'); void app.refreshNow(); }}
        onChangePc={() => { stop(); playSfx('tap'); void app.disconnect(); }}
        onSeat={() => { stop(); playSfx('tap'); setMySeat(true); }}
        onSettings={() => { stop(); controls.openSettings(); }} />
      <ReadingSettingsModal {...controls.settings} />
      <RoleSeatModal
        visible={mySeat && admitted}
        storyTitle={app.catalog.storyTitle}
        roleName={myRoleName}
        seatNumber={mySeatNumber}
        hostAddress={app.serverAddress ?? ''}
        holdReleaseMs={1100}
        avatar={myAvatar ? { kind: 'image', source: myAvatar, fallbackName: myRoleName } : { kind: 'initials', name: myRoleName }}
        onClose={() => setMySeat(false)}
        onChangeHost={() => { setMySeat(false); controls.changePc(); }}
        onReleaseRole={() => {
          app.setReleasedNotice('已退回选角界面 · ' + mySeatNumber + ' 号座现可重新认领', app.myRoleId);
          setMySeat(false);
          void app.release();
        }}
      />
    </V2Screen>
  );
}
