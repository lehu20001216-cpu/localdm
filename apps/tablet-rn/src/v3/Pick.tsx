import { Image, type ImageSource } from 'expo-image';
import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useAndroidBack } from '../components/androidSystemUi';
import { WebDialogContainer } from '../components/WebDialogContainer';
import { FadeMask } from '../v2/FadeMask';
import { MainRegion, Rise, ScreenHeading, Toast, VerticalText } from '../v2/kit';
import { Button, Dialog, Face, Hold, Icon, IconButton, T, Tap, TextTap } from './kit';
import { MARK, SONG, useV3 } from './theme';

export interface PickRole {
  id: string;
  name: string;
  /** 已批准公开的介绍；没有就传空串 */
  intro: string;
  /** 方形头像 */
  face: ImageSource | null;
  /** 铺满画面的人物画。没有就摆介绍整页，再没有就只留大字，不拿角色本顶替 */
  art: ImageSource | null;
  /** 公开的人物介绍整页 */
  page: ImageSource | null;
  /** free 可认领；taken 已有人；takeover 原平板离线、可接管 */
  state: 'free' | 'taken' | 'takeover';
  /** 已有人时写谁的平板、多久后能接管 */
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
  /** 入座后写谁是管理员 */
  admins?: string;
  holdMs: number;
  onHoldStart: (id: string) => void;
  onHoldCancel: () => void;
  onClaim: (id: string) => void;
  /** 已在确认框里点了接管 */
  onTakeover: (id: string) => void;
  /** 不等其他人，先去看本 */
  onContinue: () => void;
  error?: string;
  onDismissError: () => void;
  /** 被管理员退回选角的说明；这时要先点「重新选」才能再按住 */
  released?: string;
  onPickAgain: () => void;
  offline?: string;
  onRetry: () => void;
  onChangePc: () => void;
  onSeat: () => void;
  onSettings: () => void;
}

const COUNT = '零一两三四五六七八九十';
const lines = (text: string) => text.replace(/\s*\n\s*/g, '');

/** 选角（t05、t54）、人物介绍（t06）、等人（t07）。 */
export function PickView(p: PickViewProps) {
  const { c, dim, w, h, tall, top, bottom, left, right, reduced } = useV3();
  const [asking, setAsking] = useState<string | null>(null);
  const [intro, setIntro] = useState(false);
  const role = p.roles.find(r => r.id === p.selectedId) ?? p.roles[0];
  const seated = p.phase === 'joined' || p.phase === 'full' || p.phase === 'preparing';
  const locked = seated || p.phase === 'claiming';
  const confirming = asking !== null && asking === role?.id && role.state === 'takeover' && !locked;
  useEffect(() => { if (seated) setIntro(false); }, [seated]);
  useEffect(() => { setAsking(null); }, [role?.id, role?.state, intro]);

  const step = (delta: number) => {
    const next = p.roles[p.roles.findIndex(r => r.id === role?.id) + delta];
    if (!locked && next) p.onSelect(next.id);
  };
  const swipe = Gesture.Pan().enabled(!locked).activeOffsetX([-12, 12]).failOffsetY([-24, 24]).onEnd(e => {
    if (Math.abs(e.translationX) > 46) runOnJS(step)(e.translationX < 0 ? 1 : -1);
  });

  const s = Math.max(0.55, Math.min(1.3, tall ? Math.min(w / 820, h / 1180) : Math.min(w / 1180, h / 820)));
  const face = Math.round(68 * Math.max(0.85, s));
  // 名字从顶栏下面竖着写到头像行上方，太长就整体缩小
  const room = tall ? h * 0.5 : h - top - bottom - (92 + 200) * s;
  const nameSize = Math.min(88 * s, room / Math.max(1, [...(role?.name ?? '')].length) / 1.1);
  const nameLeft = left + (tall ? 40 : 52) * s;
  const taken = role?.state === 'taken' && p.phase === 'pick' && !p.released;
  const owner = role?.owner || '已经有人演了';
  const left0 = Math.max(0, p.roles.length - p.joined);
  const wait = p.phase === 'full' ? '人齐了' : p.phase === 'preparing' ? '正在准备'
    : left0 ? `还差${COUNT[left0] ?? ` ${left0} `}位，可以先看着` : '可以先看着';
  // 横屏头像行给右边的按钮让位；竖屏各占一行
  const side = seated ? 440 : 330;
  const rowWidth = tall ? w - left - right : Math.max(160, w - left - right - side - 36);
  const crowded = p.roles.length * (Math.max(face + 18, 86) + 12) + 80 > rowWidth;

  const claim = (where: 'hold' | 'intro') => !role || p.released ? null
    : role.state === 'takeover' && p.phase === 'pick' ? <Button testID="role-takeover" label="接管座位" onPress={() => setAsking(role.id)} />
      : <Hold testID={where === 'intro' ? 'role-intro-claim' : 'role-hold-claim'} hint={p.phase === 'claiming' ? '正在告诉电脑' : '按住'} label={`就演${role.name}`} holdMs={p.holdMs}
        disabled={role.state === 'taken'} busy={p.phase === 'claiming'} look={where === 'intro' && tall ? 'paper' : 'solid'}
        onStart={() => p.onHoldStart(role.id)} onCancel={p.onHoldCancel} onDone={() => p.onClaim(role.id)} />;

  const size = Math.max(17, 21 * s);
  const about = role && <>
    {!!role.intro && <T song size={size} lines={tall ? 4 : 6} style={{ lineHeight: size * 1.9 }}>{lines(role.intro)}</T>}
    <View style={{ alignSelf: 'flex-start', marginLeft: -10 }}><TextTap testID="role-open-intro" label={role.page ? '看人物介绍页' : '看人物介绍'} onPress={() => setIntro(true)} /></View>
  </>;
  const pageHeight = tall ? h * 0.5 : Math.min(606 * s, h - top - bottom - 210 * s);
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: c.bg }]}>
      <MainRegion testID="pick-main" style={StyleSheet.absoluteFill}>
        <ScreenHeading level={1} visuallyHidden testID="pick-screen-heading">{role ? `${p.title ? `${p.title} · ` : ''}选角色：${role.name}` : p.title || '选角色'}</ScreenHeading>
        <GestureDetector gesture={swipe}>
          <View style={StyleSheet.absoluteFill}>
            {role?.art ? (
              <FadeMask pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width: w, height: tall ? h * 0.7 : h }}
                fades={tall ? [{ axis: 'y', stops: [[0, 1], [0.6, 1], [1, 0]] }, { axis: 'x', stops: [[0, 0.2], [0.4, 0.8], [0.6, 1], [1, 1]] }]
                  : [{ axis: 'x', stops: dim ? [[0, 0], [0.04, 0], [0.42, 0.65], [0.7, 1], [1, 1]] : [[0, 0], [0.1, 0], [0.5, 0.4], [0.76, 1], [1, 1]] }, { axis: 'y', stops: [[0, 1], [0.54, 1], [0.86, 0], [1, 0]] }]}>
                <Image source={role.art} accessibilityLabel={`${role.name}的画`} contentFit="cover" contentPosition={{ left: '60%', top: '40%' }} cachePolicy="memory-disk"
                  transition={reduced ? 0 : 420} style={StyleSheet.absoluteFill} />
              </FadeMask>
            ) : role?.page && (
              <Rise key={role.id} from={18} duration={420} style={[styles.page, { top: top + Math.max(66, 72 * s), right: right + (tall ? 40 : 96) * s, height: pageHeight, width: pageHeight * 2 / 3 }]}>
                <Tap accessibilityLabel={`看${role.name}的介绍页`} onPress={() => setIntro(true)} style={StyleSheet.absoluteFill}>
                  <Image source={role.page} contentFit="cover" cachePolicy="memory-disk" style={StyleSheet.absoluteFill} />
                </Tap>
              </Rise>
            )}
          </View>
        </GestureDetector>

        {role && (
          <View pointerEvents="box-none" style={{ position: 'absolute', left: nameLeft, top: top + (tall ? 100 : 92) * s, flexDirection: 'row', gap: 32 * s }}>
            <View key={role.id} pointerEvents="none">
              <VerticalText columns={[role.name]} size={nameSize} pitch={nameSize * 1.1} columnWidth={nameSize * 1.1} animateFrom={0}
                style={{ fontFamily: SONG, fontWeight: '700', color: c.fg }} />
            </View>
            {!tall && <View pointerEvents="box-none" style={{ width: Math.min(420 * s, w * 0.45), paddingTop: 10 * s }}>{about}</View>}
          </View>
        )}

        <View pointerEvents="box-none" style={[styles.foot, { bottom: bottom + 34 * s, paddingRight: right + 36 }, tall && styles.footTall]}>
          {/* 竖屏的介绍挪到画的下面，不压在画上 */}
          {tall && <View pointerEvents="box-none" style={{ paddingLeft: left + 40, maxWidth: 720 }}>{about}</View>}
          {/* 人多时头像行自己横着滑，不挤到右边的按钮 */}
          <FadeMask style={{ width: rowWidth }} fades={[{ axis: 'x', stops: [[0, 1], [crowded ? Math.max(0, 1 - 60 / rowWidth) : 1, 1], [1, crowded ? 0 : 1]] }]}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={[styles.faces, { paddingLeft: left + 40, paddingRight: crowded ? 64 : 8 }]}>
              {p.roles.map((r, i) => {
                const on = r.id === role?.id, gone = r.state === 'taken' && !seated;
                return (
                  <Tap key={r.id} testID={`role-seat-${i}`} accessibilityRole="radio" accessibilityLabel={r.name} accessibilityState={{ checked: on, disabled: locked }}
                    accessibilityHint={r.state === 'takeover' ? '原来的平板离线了，可以接管' : gone ? r.owner || '已经有人演了' : '看这个人'}
                    onPress={() => { if (!locked) p.onSelect(r.id); }} style={[styles.face, { minWidth: Math.max(86, face + 18) }]}>
                    <View style={[{ borderRadius: face, padding: 4, margin: -1, borderWidth: 3, borderColor: on ? MARK : 'transparent' }, gone && !on && { opacity: 0.34 }]}>
                      <Face source={r.face} name={r.name} size={face} />
                    </View>
                    <T size={14} lines={1} bold={on} dim={on ? undefined : gone ? 3 : 2} style={{ maxWidth: 104 }}>{on || !gone ? r.name : '有人了'}</T>
                    {r.state === 'takeover' && <T size={14} dim={3} style={{ marginTop: -7 }}>可接管</T>}
                  </Tap>
                );
              })}
            </ScrollView>
          </FadeMask>
          {!tall && <View pointerEvents="none" style={{ flex: 1 }} />}
          <View pointerEvents="box-none" style={[styles.act, tall && { alignSelf: 'flex-end', paddingLeft: left + 40 }, tall && !seated && styles.actTall]}>
            {seated ? <>
              <View accessibilityLiveRegion="polite" style={{ alignItems: 'flex-end', flexShrink: 1 }}>
                <T song bold size={25} lines={1}>{`你是${role?.name ?? ''}`}</T>
                <T size={16} dim={2}>{wait}</T>
                {!!p.admins && <T testID="seat-admin-names" size={14} dim={3} lines={2} style={{ textAlign: 'right' }}>{p.admins}</T>}
              </View>
              {p.phase === 'joined' && <Button testID="seat-skip" label="先去看本" onPress={p.onContinue} />}
            </> : <>
              {taken && !intro && <View pointerEvents="none" style={!tall && styles.owner}><T testID="role-owner" size={15} dim={2} lines={3} style={{ textAlign: 'right' }}>{owner}</T></View>}
              {!intro && claim('hold')}
              {!!p.released && <Button testID="role-release-pick-again" label="重新选" onPress={p.onPickAgain} />}
            </>}
          </View>
        </View>
      </MainRegion>

      <View testID="pick-banner" accessibilityLabel="顶部栏" pointerEvents="box-none" style={[styles.top, { top: top + 16, left: left + 20, right: right + 20 }]} {...({ role: 'banner' } as Record<string, unknown>)}>
        {!seated && <Tap testID="rolepick-change-pc-btn" accessibilityLabel="换电脑" onPress={p.onChangePc} style={styles.back}><Icon name="pc" color={c.fg2} /><T size={17} dim={2}>换电脑</T></Tap>}
        <View style={{ flex: 1 }} />
        {seated && <IconButton testID="seat-details" icon="seat" label="我的座位" onPress={p.onSeat} />}
        <IconButton testID="tool-settings-btn" icon="set" label="设置" onPress={p.onSettings} />
      </View>

      {intro && role && <IntroPage role={role} owner={taken ? owner : null} claim={!seated && claim('intro')} onClose={() => setIntro(false)} />}

      {!!p.error && !seated && <Toast text={p.error} label={`${p.error}，关闭认领提示`} bottom={(tall ? 400 : 150) + bottom} onPress={p.onDismissError} />}
      {!!p.released && !seated && <Toast text={p.released} bottom={(tall ? 400 : 150) + bottom} />}
      {!!p.offline && <Toast text={`${p.offline}　点这里重连`} bottom={(tall ? 464 : 214) + bottom} onPress={p.onRetry} />}

      <Dialog visible={confirming} title={`接管${role?.name ?? ''}`} width={560} onClose={() => setAsking(null)}>
        <T song bold size={30}>{`接管${role?.name ?? ''}？`}</T>
        <T size={18} dim={2} style={{ lineHeight: 31, marginTop: 14, marginBottom: 28 }}>原来那台平板离线超过 45 秒了。读到哪一页会留着，那台平板会退出这个角色。</T>
        <View style={styles.pair}>
          <Button label="接管" accessibilityLabel="确认接管" onPress={() => { setAsking(null); if (role) p.onTakeover(role.id); }} />
          <TextTap label="取消" onPress={() => setAsking(null)} />
        </View>
      </Dialog>
    </View>
  );
}

/** t06：介绍页从右边推出来，整页看得全；没有整页就写文字。 */
function IntroPage({ role, owner, claim, onClose }: { role: PickRole; owner: string | null; claim: React.ReactNode; onClose: () => void }) {
  const { c, w, h, tall, top, bottom, right, reduced } = useV3();
  const x = useSharedValue(1);
  useEffect(() => { x.value = withTiming(0, { duration: reduced ? 1 : 300, easing: Easing.out(Easing.cubic) }); }, [reduced, x]);
  // 竖屏铺满宽，按钮压在页脚；横屏占右半边，按钮留在左边
  const width = tall ? Math.min(w, 760) : Math.min(w * 0.56, Math.max(420, h * 0.72));
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.value * width }] }), [width]);
  const [broken, setBroken] = useState<ImageSource | null>(null);
  useAndroidBack(60, true, () => { onClose(); return true; });
  const page = role.page && role.page !== broken ? role.page : null;
  const act = !!(claim || owner) && (
    <View pointerEvents="box-none" style={[styles.introAct, tall ? { right: right + 28, alignItems: 'flex-end' } : { left: 52 }, { bottom: bottom + 40 }]}>
      {!!owner && <View pointerEvents="none" style={tall && [styles.owner0, { backgroundColor: '#f6f6f1' }]}><T testID="role-intro-owner" size={15} style={{ color: tall ? '#4a5751' : c.fg2 }}>{owner}</T></View>}
      {claim}
    </View>
  );
  return (
    <WebDialogContainer visible accessibilityLabel={`人物介绍：${role.name}`} onClose={onClose} accessibilityViewIsModal style={[StyleSheet.absoluteFill, { zIndex: 50 }]}>
      <Tap accessibilityLabel="关闭人物介绍" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: c.veil }]} />
      <Animated.View style={[styles.sheet, { width }, slide]}>
        <ScrollView contentContainerStyle={{ minHeight: h, paddingTop: top, paddingBottom: (tall ? 150 : 0) + bottom, justifyContent: 'center' }}>
          {page ? <Image source={page} accessibilityLabel={`${role.name}的介绍页`} contentFit="contain" cachePolicy="memory-disk" onError={() => setBroken(page)}
            style={{ width: '100%', aspectRatio: 0.7071 }} /> : <View style={styles.words}>
            <T song bold size={44} style={{ color: '#17201c', marginBottom: 20 }}>{role.name}</T>
            <T song size={20} style={{ color: '#17201c', lineHeight: 38 }}>{lines(role.intro) || '这个角色还没有公开的介绍。'}</T>
          </View>}
        </ScrollView>
        <View style={{ position: 'absolute', right: right + 14, top: top + 14 }}>
          <Tap testID="role-intro-close" accessibilityLabel="关闭" onPress={onClose} style={styles.shut}><Icon name="x" color="#17201c" /></Tap>
        </View>
      </Animated.View>
      {act}
    </WebDialogContainer>
  );
}

const styles = StyleSheet.create({
  page: { position: 'absolute', borderRadius: 12, overflow: 'hidden', boxShadow: '0 24px 60px rgba(0,0,0,.36)' },
  foot: { position: 'absolute', left: 0, right: 0, flexDirection: 'row', alignItems: 'flex-end' },
  footTall: { flexDirection: 'column', alignItems: 'stretch', gap: 24 },
  faces: { gap: 12, paddingTop: 6, alignItems: 'flex-start', minWidth: '100%' },
  face: { alignItems: 'center', gap: 6 },
  act: { flexDirection: 'row', alignItems: 'center', gap: 24, flexShrink: 0 },
  actTall: { flexDirection: 'column', alignItems: 'flex-end', gap: 12 },
  owner: { position: 'absolute', right: 0, bottom: 84, width: 320 },
  owner0: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8 },
  top: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 4, zIndex: 20 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 46, paddingRight: 12 },
  pair: { flexDirection: 'row', alignItems: 'center', gap: 22 },
  sheet: { position: 'absolute', right: 0, top: 0, bottom: 0, backgroundColor: '#f6f6f1', boxShadow: '-30px 0 80px rgba(0,0,0,.5)' },
  words: { paddingHorizontal: 52, paddingVertical: 28 },
  shut: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(246,246,241,.88)' },
  introAct: { position: 'absolute', gap: 12, zIndex: 2 },
});
