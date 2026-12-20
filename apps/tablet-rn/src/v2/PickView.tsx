import { Image, type ImageSource } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { WEB_NON_FOCUSABLE_PROPS } from '../components/webAria';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { FadeMask } from './FadeMask';
import { verticalColumns } from './fanLayout';
import { Avatar, Capsule, Dialog, Glow, HoldDial, IconButton, MainRegion, Rise, RoundButton, ScreenHeading, TextButton, Toast, V2Pressable, VerticalText } from './kit';
import { SONG, useV2 } from './theme';

export interface PickRole {
  id: string;
  name: string;
  /** 已批准公开的介绍；没有就传空串 */
  intro: string;
  /** 方形头像（role.seatImage） */
  face: ImageSource | null;
  /** 铺满画面的人物画。没有就只留大字和底光，不拿角色本顶替 */
  art: ImageSource | null;
  /** 公开介绍整页（role.publicImageUrl），只在「人物介绍」里看 */
  page: ImageSource | null;
  /** free 可认领；taken 已有人；takeover 原平板离线、可接管 */
  state: 'free' | 'taken' | 'takeover';
  /** 已有人时显示谁的平板 */
  owner?: string;
}

export interface PickViewProps {
  title: string;
  roles: readonly PickRole[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** pick 选角；claiming 已按满、等电脑确认；joined 等其他人；full 人齐了；preparing 正在准备 */
  phase: 'pick' | 'claiming' | 'joined' | 'full' | 'preparing';
  joined: number;
  /** 入座后显示的管理员名单（adminCaption） */
  admins?: string;
  holdMs: number;
  /** 开始按：对应 app.startSeatHold */
  onHoldStart: (id: string) => void;
  /** 没按满：对应 app.stopSeatHold */
  onHoldCancel: () => void;
  onClaim: (id: string) => void;
  /** 用户已在确认框里点了「确认接管」 */
  onTakeover: (id: string) => void;
  /** 先往后走，不等其他人 */
  onContinue: () => void;
  /** 认领失败的原因 */
  error?: string;
  onDismissError: () => void;
  /** 被管理员退回选角时的说明；这时不能直接按住认领，要先点「选择座位」 */
  released?: string;
  onPickAgain: () => void;
  /** 断线时的说明 */
  offline?: string;
  onRetry: () => void;
  onChangePc: () => void;
  onSeat: () => void;
  onSettings: () => void;
}

export function PickView(p: PickViewProps) {
  const { c, w, h, s, tall, dt, db, reduced } = useV2();
  const [asking, setAsking] = useState<string | null>(null);
  const [intro, setIntro] = useState(false);
  const role = p.roles.find(r => r.id === p.selectedId) ?? p.roles[0];
  const seated = p.phase === 'joined' || p.phase === 'full' || p.phase === 'preparing';
  const locked = seated || p.phase === 'claiming';
  const confirming = asking !== null && asking === role?.id && role.state === 'takeover' && !locked;

  useEffect(() => { if (seated) setIntro(false); }, [seated]);
  useEffect(() => { setAsking(null); }, [role?.id, role?.state, intro]);
  useAndroidBack(60, confirming || intro, () => { if (confirming) setAsking(null); else setIntro(false); return true; });

  const step = (delta: number) => {
    const at = p.roles.findIndex(r => r.id === role?.id);
    const next = p.roles[at + delta];
    if (!locked && next) p.onSelect(next.id);
  };
  const swipe = Gesture.Pan().enabled(!locked).activeOffsetX([-12, 12]).failOffsetY([-24, 24]).onEnd(e => {
    if (Math.abs(e.translationX) > 46) runOnJS(step)(e.translationX < 0 ? 1 : -1);
  });

  const size = (tall ? 112 : 116) * s;
  // 名字最长能占到头像行上方；放不下时整体缩小
  const nameRoom = (tall ? h * 0.6 : h - 300 * s) - dt;
  const nameSize = Math.min(size, nameRoom / Math.max(1, [...(role?.name ?? '')].length) / 1.04);
  const introSize = (tall ? 28 : 22) * s;
  const introMaxChars = Math.min(10, Math.max(6, Math.floor((h - 360 * s - dt) / (introSize * 1.16))));
  const introColumns = verticalColumns(role?.intro ?? '', introMaxChars);

  const claim = () => {
    if (!role || p.released) return null;
    if (role.state === 'takeover' && p.phase === 'pick') {
      return <TextButton testID="role-takeover" text="接管座位" onPress={() => setAsking(role.id)}
        textStyle={{ fontSize: 22, fontWeight: '600', color: c.acc }} />;
    }
    return (
      <HoldDial testID={intro ? 'role-intro-claim' : 'role-hold-claim'} label="按住认领" holdMs={p.holdMs}
        disabled={role.state === 'taken'} busy={p.phase === 'claiming'}
        onStart={() => p.onHoldStart(role.id)} onCancel={p.onHoldCancel} onDone={() => p.onClaim(role.id)} />
    );
  };
  const status = p.phase === 'full' ? '人齐了' : p.phase === 'preparing' ? '正在准备' : `已入座，等其他人 ${p.joined} / ${p.roles.length}`;
  const showTakenOwner = role?.state === 'taken' && p.phase === 'pick' && !p.released;
  const ownerText = role?.owner || '已有人选';
  const faceSize = (tall ? 70 : 76) * Math.max(s, 0.8);
  const claimRight = tall ? 32 : 44;
  const ownerReserve = showTakenOwner && !tall ? Math.min(300, Math.max(180, Math.round(w * 0.28))) : 0;
  const rightReserve = seated && !tall ? 430 : (tall ? 132 : 150) + ownerReserve;
  const rowWidth = Math.max(120, w - claimRight - rightReserve);
  const fadeStop = Math.max(0, Math.min(1, 1 - (tall ? 44 : 60) / rowWidth));
  const ownerMaxW = tall ? Math.min(340, Math.max(180, w - 94)) : Math.max(160, ownerReserve - 20);
  const rolesOverflow = p.roles.length * (faceSize + (tall ? 12 : 20)) + (tall ? 96 : 108) > rowWidth;

  return (
    <View style={StyleSheet.absoluteFill}>
      <Glow />
      <MainRegion testID="pick-main" style={StyleSheet.absoluteFill}>
        <ScreenHeading level={1} visuallyHidden testID="pick-screen-heading">
          {role ? `${p.title ? `${p.title} · ` : ''}选角色：${role.name}` : (p.title || '选角色')}
        </ScreenHeading>
        <GestureDetector gesture={swipe}>
          <View style={StyleSheet.absoluteFill}>
            {role?.art && (
              <FadeMask
                pointerEvents="none"
                style={{ position: 'absolute', left: 0, top: 0, width: w, height: tall ? h * 0.72 : h, opacity: c.artAlpha }}
                fades={tall
                  ? [{ axis: 'y', stops: [[0, 0], [0.14, 1], [0.66, 1], [1, 0]] }]
                  : [{ axis: 'x', stops: [[0, 0], [0.06, 0], [0.34, 0.55], [0.58, 1], [1, 1]] }, { axis: 'y', stops: [[0, 0.45], [0.12, 1], [0.6, 1], [0.96, 0], [1, 0]] }]}
              >
                <Image source={role.art} alt={`${role.name}人物立绘`} accessibilityLabel={`${role.name}人物立绘`} contentFit="cover" contentPosition={{ left: '62%', top: '50%' }} cachePolicy="memory-disk"
                  transition={reduced ? 0 : 700} style={StyleSheet.absoluteFill} />
              </FadeMask>
            )}
          </View>
        </GestureDetector>

        {role && (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <View key={role.id} style={{ position: 'absolute', left: (tall ? 44 : 54) * s, top: (tall ? 100 : 104) * s + dt }}>
              <VerticalText columns={[role.name]} size={nameSize} pitch={nameSize * 1.04} columnWidth={nameSize * 1.05} animateFrom={0}
                style={{ fontFamily: SONG, fontWeight: '600', color: c.ink, textShadowColor: `rgba(${c.veil},.9)`, textShadowRadius: 40, textShadowOffset: { width: 0, height: 2 } }} />
            </View>
            {!!role.intro && (
              <Rise key={role.id + '-intro'} from={0} delay={250} duration={1000} style={tall
                ? { position: 'absolute', left: 54 * s, right: 54 * s, top: h * 0.727 }
                : { position: 'absolute', left: (54 + 172) * s, top: 116 * s + dt }}>
                {tall
                  ? <Text numberOfLines={3} style={{ fontFamily: SONG, fontWeight: '500', fontSize: introSize, lineHeight: introSize * 1.7,
                      letterSpacing: introSize * 0.16, color: c.ink }}>{role.intro.replace(/\s*\n\s*/g, '')}</Text>
                  : <VerticalText columns={introColumns.slice(0, 4)} size={introSize} pitch={introSize * 1.16} columnWidth={introSize * 2}
                      style={{ fontFamily: SONG, fontWeight: '500', color: c.ink, textShadowColor: `rgba(${c.veil},1)`, textShadowRadius: 18 }} />}
              </Rise>
            )}
          </View>
        )}

        {/* 人多时头像行自己横滑，不挤到认领键，右边渐隐 */}
        <FadeMask style={{ position: 'absolute', left: 0, width: rowWidth, bottom: (tall ? 60 : 44) + db }}
          fades={[{ axis: 'x', stops: [[0, 1], [fadeStop, 1], [1, 0]] }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}
          contentContainerStyle={{ gap: tall ? 12 : 20, paddingLeft: tall ? 32 : 54, paddingRight: tall ? 64 : 54, paddingTop: 8, alignItems: 'center' }}>
          {p.roles.map((r, i) => {
            const on = r.id === role?.id;
            const note = r.state === 'takeover' ? '可接管' : '';
            return (
              <V2Pressable key={r.id} testID={`role-seat-${i}`} feedback="scale" dimWhenDisabled={false} accessibilityRole="radio" accessibilityLabel={r.name}
                accessibilityHint={r.state === 'takeover' ? '已离线，可接管' : r.state === 'taken' ? r.owner || '已有人选' : '查看人物'}
                accessibilityState={{ checked: on, disabled: locked }} disabled={locked} onPress={() => p.onSelect(r.id)}
                style={{ alignItems: 'center', gap: 8, minWidth: faceSize }}>
                <View style={{ borderRadius: faceSize, boxShadow: on ? `0 0 0 3px ${c.bg}, 0 0 0 5px ${c.acc}` : undefined }}>
                  <Avatar source={r.face} name={r.name} size={faceSize} dim={on ? undefined : r.state === 'taken' ? 'taken' : 'idle'} decorative />
                </View>
                <Text style={{ fontFamily: SONG, fontSize: 17, fontWeight: on ? '700' : '500', color: on ? c.ink : r.state === 'taken' ? c.ink3 : c.ink2 }}>{r.name}</Text>
                {!!note && <Text style={{ fontFamily: SONG, fontSize: 13, color: c.ink3, marginTop: -6 }}>{note}</Text>}
              </V2Pressable>
            );
          })}
        </ScrollView>
        </FadeMask>
        {rolesOverflow && (
          <View
            testID="pick-roles-scroll-hint"
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: Math.max(24, rowWidth - 68),
              bottom: (tall ? 154 : 144) + db,
              paddingHorizontal: 8,
              paddingVertical: 2,
              borderRadius: 999,
              backgroundColor: c.soft,
            }}
          >
            <Text style={{ fontFamily: SONG, fontSize: 12, color: c.ink2 }}>左滑更多</Text>
          </View>
        )}

        <View pointerEvents="box-none" style={{ position: 'absolute', right: claimRight, bottom: (tall ? 52 : 34) + db, flexDirection: 'row', alignItems: 'center', gap: 26 }}>
          {seated ? <>
            <View accessibilityLiveRegion="polite" style={[{ alignItems: 'flex-end', gap: 4 }, tall && { position: 'absolute', right: 0, bottom: 128, width: w - 94 }]}>
              <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 24, color: p.phase === 'full' ? c.acc : c.ink }}>{status}</Text>
              {!!p.admins && <Text testID="seat-admin-names" style={{ fontFamily: SONG, fontSize: 15, color: c.ink2 }}>{p.admins}</Text>}
            </View>
            {p.phase === 'joined' && <RoundButton testID="seat-skip" text="先往后" label="先往后走" onPress={p.onContinue} />}
          </> : <>
            {showTakenOwner && (
              <View
                pointerEvents="none"
                style={[
                  styles.ownerWrap,
                  tall
                    ? { position: 'absolute', right: 0, bottom: 124, maxWidth: ownerMaxW }
                    : { maxWidth: ownerMaxW },
                ]}
              >
                <Text
                  testID="role-owner"
                  numberOfLines={tall ? 2 : undefined}
                  ellipsizeMode={tall ? 'tail' : undefined}
                  style={[
                    styles.ownerText,
                    { fontSize: tall ? 14 : 16, lineHeight: tall ? 19 : 22, color: c.ink2 },
                  ]}
                >
                  {ownerText}
                </Text>
              </View>
            )}
            {!intro && claim()}
          </>}
          {!!p.released && !seated && <TextButton testID="role-release-pick-again" text="选择座位" onPress={p.onPickAgain} textStyle={{ fontSize: 22, fontWeight: '600', color: c.acc }} />}
        </View>
      </MainRegion>

      <View
        testID="pick-banner"
        accessibilityLabel="顶部栏"
        pointerEvents="box-none"
        style={[styles.top, { top: 14 + dt, gap: 24, paddingRight: 22 }]}
        {...({ role: 'banner' } as Record<string, unknown>)}
      >
        <Text numberOfLines={1} style={{ marginLeft: 26, fontFamily: SONG, fontWeight: '600', fontSize: 26, color: c.ink, flexShrink: 1 }}>{p.title}</Text>
        <Capsule><IconButton testID="rolepick-change-pc-btn" icon="pc" label="换电脑" onPress={p.onChangePc} /></Capsule>
        <View style={{ flex: 1 }} />
        <Capsule>
          <IconButton testID="role-open-intro" icon="who" label="人物介绍" onPress={() => setIntro(true)} />
          {seated && <IconButton testID="seat-details" icon="seat" label="我的座位" onPress={p.onSeat} />}
          <IconButton testID="tool-settings-btn" icon="set" label="设置" onPress={p.onSettings} />
        </Capsule>
      </View>

      {intro && role && (
        <WebDialogContainer
          visible
          accessibilityLabel={`人物介绍：${role.name}`}
          onClose={() => setIntro(false)}
          accessibilityViewIsModal
          style={[StyleSheet.absoluteFill, { zIndex: 50, backgroundColor: c.bg }]}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityRole="button"
            accessibilityLabel="关闭人物介绍"
            onPress={() => setIntro(false)}
            {...WEB_NON_FOCUSABLE_PROPS}
          />
          <View pointerEvents="box-none" style={{ flex: 1, alignItems: 'center', paddingTop: 70 + dt, paddingBottom: 190 + db }}>
            {role.page && <Rise from={22} duration={350} style={{ flex: 1, aspectRatio: 0.7071, maxWidth: '88%' }}>
              <Image source={role.page} alt={`${role.name}人物介绍页`} accessibilityLabel={`${role.name}人物介绍页`} contentFit="contain" cachePolicy="memory-disk" style={{ flex: 1 }} />
            </Rise>}
          </View>
          <View pointerEvents="box-none" style={[styles.introBar, { bottom: 24 + db }]}>
            <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
              <Text style={{ fontFamily: SONG, fontWeight: '600', fontSize: 26, color: c.ink }}>{role.name}</Text>
              <ScrollView style={{ maxHeight: 96 }}>
                <Text style={{ fontFamily: SONG, fontWeight: '500', fontSize: 18, lineHeight: 30, color: c.ink2 }}>{role.intro.replace(/\s*\n\s*/g, '') || '角色档案尚未公开。'}</Text>
              </ScrollView>
            </View>
            {!seated && (
              <View pointerEvents="box-none" style={styles.introClaimWrap}>
                {showTakenOwner && (
                  <View
                    pointerEvents="none"
                    style={[
                      styles.ownerWrap,
                      { maxWidth: tall ? Math.min(220, Math.max(140, Math.round(w * 0.36))) : Math.min(280, Math.max(160, Math.round(w * 0.28))) },
                    ]}
                  >
                    <Text
                      testID="role-intro-owner"
                      style={[
                        styles.ownerText,
                        { fontSize: tall ? 14 : 16, lineHeight: tall ? 19 : 22, color: c.ink2 },
                      ]}
                    >
                      {ownerText}
                    </Text>
                  </View>
                )}
                {claim()}
              </View>
            )}
          </View>
          <View style={{ position: 'absolute', right: 44, top: 14 + dt }}>
            <Capsule><IconButton testID="role-intro-close" icon="x" label="关闭" onPress={() => setIntro(false)} /></Capsule>
          </View>
        </WebDialogContainer>
      )}

      {!!p.error && !seated && <Toast text={p.error} label={`${p.error}，关闭认领提示`} bottom={216 + db} onPress={p.onDismissError} />}
      {!!p.released && !seated && <Toast text={p.released} bottom={216 + db} />}
      {!!p.offline && <Toast text={`${p.offline}　点这里重连`} label={`${p.offline}　点这里重连`} bottom={280 + db} onPress={p.onRetry} />}

      {confirming && (
        <Dialog title={`接管「${role.name}」`} body="原平板离线已超过 45 秒。接管后保留阅读进度，原平板会退出这个角色。" onClose={() => setAsking(null)}>
          <TextButton text="取消" onPress={() => setAsking(null)} />
          <RoundButton text="接管" label="确认接管" onPress={() => { setAsking(null); p.onTakeover(role.id); }} />
        </Dialog>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  top: { position: 'absolute', zIndex: 20, left: 26, right: 26, height: 50, flexDirection: 'row', alignItems: 'center' },
  introBar: { position: 'absolute', left: 54, right: 44, flexDirection: 'row', alignItems: 'center', gap: 30 },
  introClaimWrap: { flexDirection: 'row', alignItems: 'center', gap: 20, flexShrink: 0 },
  ownerWrap: { flexShrink: 1, alignItems: 'flex-end' },
  ownerText: { fontFamily: SONG, fontWeight: '500', textAlign: 'right' },
});
