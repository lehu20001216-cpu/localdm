import { ActionPressable } from '../components/ActionPressable';
import { friction } from '../data/friction';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect, useRef, useState } from 'react';
import { AppState, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassModal } from '../components/GlassModal';
import { ReadingSheet } from '../components/ReadingSheet';
import { RoleSheet } from '../components/RoleSheet';
import { useSeatWallpaper } from '../components/useSeatWallpaper';
import { useAppState } from '../data/AppStateContext';
import { adminCaption, seatTakeoverToken } from '../data/models';
import { resolveImageSource } from '../data/fakeAssets';
import { roleIntroImageSource, seatImageSource } from '../data/pageImages';
import { useTheme } from '../theme/ThemeContext';
import { useAppReducedMotion } from '../theme/motion';
import { FONT, SHAPE } from '../theme/tokens';
import { playSfx } from '../utils/sfx';
import { LEADING, SPACE, TYPE_SCALE, alpha, dur } from '../theme/design';
import { APP_MOTION } from '../theme/appMotion';

const holdMs = dur('sF.holdClaim');

export function RolePickScreen() {
  const app = useAppState();
  const palette = useTheme();
  const reduced = useAppReducedMotion();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const tall = width <= height;
  const roles = app.catalog.roles;
  const key = JSON.stringify([app.catalog.sessionId, app.catalog.generation, roles.map(r => r.seatImage)]);
  const waiting = app.stage === 'waitingSeats';
  const admitted = waiting || app.stage === 'inGame';
  const [picked, setPicked] = useState<string | null>(null);
  const [confirmToken, setConfirmToken] = useState<string | null>(null);
  const [failedPhotos, setFailedPhotos] = useState('');
  const [intro, setIntro] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);
  const [settings, setSettings] = useState(false);
  const [mySeat, setMySeat] = useState(false);
  const [error, setError] = useState('');
  const [lit, setLit] = useState(false);
  const [pending, setPending] = useState(false);
  const [holding, setHolding] = useState(false);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const confirm = useRef<ReturnType<typeof setTimeout> | null>(null);
  const request = useRef(false);
  const holdFired = useRef(false);
  const mounted = useRef(true);
  const wallpaper = useSeatWallpaper();
  const pct = useSharedValue(0);
  const flash = useSharedValue(0);
  const light = useAnimatedStyle(() => ({ opacity: pct.value }));
  const pulse = useAnimatedStyle(() => ({ opacity: flash.value, transform: [{scale: 1 + .055 * (1 - flash.value)}] }));
  const fill = useAnimatedStyle(() => ({ transform: [{ translateX: (pct.value - 1) * 186 }] }));
  const usePhotos = failedPhotos !== key && roles.length > 0 && roles.every(r => r.seatImage);
  const selected = roles.find(r => r.roleId === (admitted ? app.myRoleId : picked ?? app.releasedRoleId)) ??
    roles.find(r => app.ownsOrFree(r.roleId)) ?? roles[0];
  const index = selected ? roles.indexOf(selected) : -1;
  const taken = !selected || !app.ownsOrFree(selected.roleId);
  const blocked = taken || pending || app.claiming || admitted || lit;
  const offer = !admitted && app.online && selected && !app.releasedSeatNotice
    ? seatTakeoverToken(app.catalog, selected.roleId) : null;
  useEffect(() => { setConfirmToken(null); }, [offer, intro, settings, key]);
  const count = roles.filter(r => app.catalog.claimedRoles.has(r.roleId)).length;
  const full = waiting && count === roles.length && count > 0;
  const diameter = Math.max(130, Math.round(Math.min(width * (tall ? .68 : .44), height * (tall ? .36 : .56), 560)));
  const rise = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - pct.value) * diameter }] }));
  const completeCover = intro && !coverFailed && selected?.publicImageUrl ?
    resolveImageSource(roleIntroImageSource(app,selected.roleId,selected.publicImageUrl)) : null;
  // Keep the entire row visible on a tablet when possible. On smaller screens the selected seat stays reachable by swipe.
  const compact = tall || width < roles.length * 164 + 52;
  const seatWidth = compact ? Math.max(88,Math.min(116,Math.floor((width-52)/Math.max(1,roles.length))-12)) : 152;
  const strip = useRef<React.ElementRef<typeof ScrollView>>(null);

  function stop() {
    if (hold.current !== null) clearTimeout(hold.current);
    hold.current = null;
    app.stopSeatHold();
    setHolding(false);
    if (!request.current) pct.value = reduced ? 0 : withTiming(0, APP_MOTION.seatHoldCancel);
  }

  useEffect(() => {
    mounted.current = true;
    const sub = AppState.addEventListener('change', state => { if (state !== 'active') stop(); });
    return () => {
      mounted.current = false;
      sub.remove();
      app.stopSeatHold();
      if (hold.current !== null) clearTimeout(hold.current);
      if (confirm.current !== null) clearTimeout(confirm.current);
      hold.current = null;
      confirm.current = null;
    };
  },[app,key]);
  useEffect(() => {
    if ((!pending && blocked) || settings || mySeat || !app.online) stop();
    if (admitted) setIntro(false);
    if (!admitted && !pending) { setLit(false); setMySeat(false); }
    if (app.releasedRoleId) setPicked(app.releasedRoleId);
  },[blocked,settings,mySeat,admitted,pending,app.online,app.releasedRoleId,key]);
  useEffect(() => {
    if ((full || lit) && !reduced) {
      flash.value = 1;
      flash.value = withTiming(0, APP_MOTION.seatConfirmFlash);
    } else flash.value = 0;
  }, [lit,full,reduced]);

  async function submit(role: NonNullable<typeof selected>, takeover?: string) {
    hold.current = null;
    const allowed = takeover ? takeover === seatTakeoverToken(app.catalog, role.roleId) : app.ownsOrFree(role.roleId);
    if (request.current || app.claiming || app.stage !== 'pickRole' || !allowed) {
      stop();
      return;
    }
    friction.tap('claim', true);
    request.current = true;
    setHolding(false);
    setPending(true);
    pct.value = 1;
    setIntro(false);
    const client = app.api;
    try {
      const result = await (takeover ? app.claim(role.roleId, takeover) : app.claim(role.roleId));
      if (client !== app.api) return;
      if (result || app.myRoleId !== role.roleId) {
        if (mounted.current) setError('「' + role.displayName + '」' + (result || '没选上，请再点一次'));
        return;
      }
      playSfx('done');
      if (Platform.OS !== 'web') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)?.catch(() => {});
      if (mounted.current && !reduced) {
        setLit(true);
        confirm.current = setTimeout(() => setLit(false), APP_MOTION.seatConfirmFlash.duration);
      }
    } catch {
      if (mounted.current) setError('没连上电脑，请再点一次');
    } finally {
      app.stopSeatHold();
      request.current = false;
      if (mounted.current) {
        setPending(false);
        pct.value = reduced ? 0 : withTiming(0, APP_MOTION.seatClaimReset);
      }
    }
  }

  function begin() {
    if (!selected || blocked || hold.current !== null || request.current) return;
    holdFired.current = false;
    setError('');
    playSfx('down');
    setHolding(true);
    app.startSeatHold(selected.roleId);
    pct.value = reduced ? 1 : withTiming(1,{duration:holdMs,easing:Easing.linear});
    hold.current = setTimeout(() => { holdFired.current = true; void submit(selected); },holdMs);
  }
  function choose(i: number) {
    if (pending || admitted || !roles[i]) return;
    stop();
    setError('');
    if (app.releasedSeatNotice) app.setReleasedNotice(null);
    setPicked(roles[i].roleId);
    strip.current?.scrollTo({x:Math.max(0,(i+.5)*(seatWidth+12)-width/2+20),animated:!reduced});
    playSfx('tap');
  }
  const swipe = PanResponder.create({
    onMoveShouldSetPanResponder: (_,g) => !pending && !admitted && !holding && Math.abs(g.dx)>12 && Math.abs(g.dx)>Math.abs(g.dy)*1.5,
    onPanResponderRelease: (_,g) => {if (Math.abs(g.dx)>30) choose(index+(g.dx<0?1:-1));},
  });

  function owner(i:number){
    const r=roles[i]!;
    if (seatTakeoverToken(app.catalog, r.roleId)) return '已离线 · 可接管';
    return app.catalog.devices?.find(d=>d.roleId ? d.roleId===r.roleId : d.roleName===r.displayName)?.label || '已被认领';
  }
  function portrait(i:number,d:number,bright:boolean,hero=false){
    const role=roles[i];
    if (!role) return null;
    // 无真人头像时整本统一用名字底板（以后加动物头像时在此按序位提供）
    const image = usePhotos && role.seatImage ? seatImageSource(app.api, role.seatImage) : undefined;
    const charging = i === index && !admitted && !taken;
    const dim = !bright || charging;
    // 仅用选角接口下发的公开头像，不将角色本或未授权的页面用作底图。
    return <View style={{width:d,height:d,borderRadius:hero ? SHAPE.hero : d/2,backgroundColor:palette.deep,overflow:'hidden',
      borderWidth:hero ? 0 : bright ? 2 : 1,borderColor:bright?palette.brass:palette.line}}>
      {image ? <View style={[StyleSheet.absoluteFill, dim && {opacity: hero ? .72 : .42},
          dim && Platform.OS === 'web' && {filter:'grayscale(1)'}]}>
        <Image source={image} contentFit="cover" transition={0} style={StyleSheet.absoluteFill}
        recyclingKey={key+role.roleId} cachePolicy="memory-disk"
        onError={usePhotos && app.online ? ()=>setFailedPhotos(key) : undefined}/>
        </View>
       : <View style={[StyleSheet.absoluteFill,styles.center,{backgroundColor:alpha(palette.brass,bright ? .17 : .06)}]}>
          <Text adjustsFontSizeToFit numberOfLines={2} style={{fontFamily:FONT.disp,textAlign:'center',maxWidth:'82%',
            fontSize:d*.75/Math.max(2,role.displayName.length>4?Math.ceil(role.displayName.length/2):role.displayName.length),
            color:bright?palette.brass:palette.ink2}}>
            {role.displayName}</Text></View>}
      {charging && image && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill,light]}>
        <Image source={image} contentFit="cover" cachePolicy="memory-disk" transition={0} style={StyleSheet.absoluteFill}/>
      </Animated.View>}
      {charging && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill,rise,
        {backgroundColor:alpha(palette.brass,.15),borderTopWidth:2,borderTopColor:palette.brass}]}/>}
      {hero && image && <LinearGradient pointerEvents="none"
        colors={[alpha(palette.bg, .02), alpha(palette.bg, .05), palette.bg]}
        locations={[0, .68, 1]} start={{x:1,y:0}} end={tall ? {x:1,y:1} : {x:0,y:0}}
        style={StyleSheet.absoluteFill}/>}
    </View>;
  }
  function pill(id:string,label:string,press:()=>void,solid=false){
    return <ActionPressable testID={id} accessibilityRole="button" accessibilityLabel={label} onPress={press}
      style={[styles.pill,{borderColor:solid ? palette.brass : palette.inkFaint,backgroundColor:solid ? palette.brass : palette.inkFaint}]}>
      <Text style={{fontFamily:FONT.serif,fontSize:solid ? TYPE_SCALE.section : TYPE_SCALE.prose,color:solid?palette.on:palette.ink}}>{label}</Text>
    </ActionPressable>;
  }
  function claimButton(id:string) {
    if (offer && selected && !pending && !app.claiming) {
      if (confirmToken !== offer) return pill(id, '接管座位', () => { setError(''); setConfirmToken(offer); }, true);
      return <View style={{gap:12, flexShrink:1}}>
        <Text accessibilityRole="alert" style={{fontFamily:FONT.sans, fontSize:16, color:palette.ink}}>
          原平板离线已超过 45 秒。接管「{selected.displayName}」将保留阅读进度，原平板将退出该角色。
        </Text>
        <View style={[styles.top, {flexWrap:'wrap'}]}>
          {pill(id+'-cancel', '取消', () => setConfirmToken(null))}
          {pill(id+'-confirm', '确认接管', () => { setConfirmToken(null); void submit(selected, offer); }, true)}
        </View>
      </View>;
    }
    const label = pending ? '正在确认' : holding ? '按住不松' : '按住认领';
    return <Pressable testID={id} disabled={blocked} accessibilityLabel="按住认领" accessibilityRole="button"
      accessibilityState={{busy:pending,disabled:blocked}} onPressIn={begin} onPressOut={stop} onPress={() => { if (!holdFired.current) friction.tap('claim', false); }}
      style={[styles.pill,{width:184,height:56,overflow:'hidden',backgroundColor:palette.brass,borderColor:palette.brass,opacity:taken ? .45 : 1}]}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill,fill,{backgroundColor:alpha(palette.on,.18)}]}/>
      <Text style={{fontFamily:FONT.serif,fontSize:TYPE_SCALE.section,letterSpacing:1,color:palette.on}}>{label}</Text>
    </Pressable>;
  }

  return <View style={{flex:1,paddingTop:insets.top+12,paddingBottom:insets.bottom+12,
    paddingLeft:insets.left+20,paddingRight:insets.right+20}}>
    <LinearGradient pointerEvents="none" colors={[alpha(palette.blobA,.36),alpha(palette.bg,.13),alpha(palette.brass,.09)]}
      start={{x:0,y:0}} end={{x:1,y:1}} style={StyleSheet.absoluteFill}/>
    <View style={[styles.top, {flexWrap:'wrap'}]}>
      <Text numberOfLines={2} style={{flexShrink:1,fontSize:TYPE_SCALE.section,fontFamily:FONT.serif,color:palette.ink}}>{app.catalog.storyTitle}</Text>
      {pill('rolepick-change-pc-btn','换电脑',()=>void app.disconnect())}
      <View style={{flex:1}}/>
      {admitted && pill('seat-details','我的座位',()=>setMySeat(true))}
      {pill('tool-settings-btn','设置',()=>setSettings(true))}
    </View>
    <ScrollView contentContainerStyle={[styles.center,{flexGrow:1,paddingVertical:SPACE[4]}]} showsVerticalScrollIndicator={false}>
      <View style={[styles.center,{flexDirection:tall?'column':'row-reverse',gap:tall?SPACE[5]:SPACE[8],width:'100%'}]}>
        <View {...swipe.panHandlers} style={[styles.center,{width:diameter,height:diameter}]}>
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill,pulse,{borderRadius:SHAPE.hero,backgroundColor:alpha(palette.brass,.53)}]}/>
          {portrait(index,diameter,true,true)}
        </View>
        <View style={{width:Math.min(tall?530:width*.4,width-62),alignItems:tall?'center':'flex-start',gap:SPACE[4]}}>
          <Text style={{fontFamily:FONT.serif,fontSize:TYPE_SCALE.prose,color:palette.brass,letterSpacing:SPACE[1]}}>
            {admitted?'已入座':taken&&selected?owner(index):'今晚你是'}</Text>
          <Text style={{fontFamily:FONT.serif,fontWeight:'600', fontSize:(selected?.displayName.length ?? 0)>6?TYPE_SCALE.title:Math.min(TYPE_SCALE.display*2,width*.085),color:palette.ink,
            textAlign:tall?'center':'left'}}>{selected?.displayName ?? '请选择角色'}</Text>
          {selected?.publicDescription && <Text numberOfLines={3} style={{fontFamily:FONT.serif,fontSize:TYPE_SCALE.section,lineHeight:LEADING.prose+SPACE[1],color:palette.ink2,
            textAlign:tall?'center':'left'}}>{selected.publicDescription}</Text>}
          {admitted && <Text accessibilityLiveRegion="polite" style={{color:palette.brass,fontSize:18,fontFamily:FONT.serif}}>
            {lit?'已入座':full?'人齐了':waiting?'等其他人入座':'正在准备'} · {count} / {roles.length}</Text>}
            {admitted && <Text testID="seat-admin-names" accessibilityLiveRegion="polite"
              style={{color:palette.ink,fontSize:16,fontFamily:FONT.sans}}>{adminCaption(app.ui)}</Text>}
            <View style={[styles.top,{flexWrap:'wrap',justifyContent:tall?'center':'flex-start'}]}>
            {!admitted && !app.releasedSeatNotice && claimButton('role-hold-claim')}
            {waiting && !lit && pill('seat-skip','先往后走',()=>void app.continueFromSeats(),true)}
            {selected && pill('role-open-intro','人物介绍',()=>{setCoverFailed(false);setIntro(true);})}
          </View>
        </View>
      </View>
      {!app.online && app.api && <View style={[styles.center,{gap:8}]}>
        <Text style={{color:palette.ink2,fontFamily:FONT.sans}}>{app.linkFailureText}</Text>
        {pill('seat-retry','正在重连，点击重试',()=>void app.refreshNow())}
      </View>}
      {app.releasedSeatNotice && !admitted && <View style={[styles.top,{flexWrap:'wrap'}]}>
        <Text style={{color:palette.ink2,fontFamily:FONT.sans,flexShrink:1}}>{app.releasedSeatNotice}</Text>
        {pill('role-release-pick-again','选择座位',()=>{app.setReleasedNotice(null);setPicked(selected?.roleId ?? null);})}</View>}
      {!!error && !admitted && <ActionPressable accessibilityRole="button" accessibilityLabel="关闭认领提示" onPress={()=>setError('')} style={[styles.center,{minHeight:48}]}>
        <Text accessibilityRole="alert" style={{fontSize:16,color:palette.warn}}>{error}</Text>
      </ActionPressable>}
      <View style={{width:'100%',marginTop:tall?SPACE[5]:SPACE[8]}}>
        <ScrollView horizontal ref={strip} showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.top,{flexGrow:1,justifyContent:'center',paddingHorizontal:SPACE[2]}]}>
          {roles.map((r,i)=>{
            const joined = app.catalog.claimedRoles.has(r.roleId);
            const current = i === index;
            return <ActionPressable key={r.roleId} testID={'role-seat-'+i} accessibilityRole="button" accessibilityLabel={r.displayName}
              accessibilityHint={joined?owner(i):'查看人物'} accessibilityState={{selected:current,disabled:admitted || pending,busy:pending}}
              disabled={admitted || pending} onPress={()=>choose(i)}
            style={[styles.center,{width:seatWidth,paddingHorizontal:SPACE[1],paddingVertical:SPACE[2],
              gap:SPACE[2],minHeight:SHAPE.androidTouch,borderRadius:SHAPE.panel,
              backgroundColor:current ? alpha(palette.brass,.10) : 'transparent'}]}>
            {portrait(i,Math.min(seatWidth - SPACE[4],compact ? 60 : 72),current || joined)}
            <View style={{maxWidth:seatWidth-SPACE[2],alignItems:'center',gap:SPACE[1]}}>
              <Text style={{textAlign:'center',color:current ? palette.brass : joined ? palette.ink2 : palette.ink,fontFamily:FONT.serif,fontSize:TYPE_SCALE.prose}}>{r.displayName}</Text>
              {joined && <Text numberOfLines={2} style={{textAlign:'center',color:palette.ink2,fontSize:TYPE_SCALE.meta,fontFamily:FONT.sans}}>{app.myRoleId===r.roleId?'本人':owner(i)}</Text>}
              </View>
            </ActionPressable>;
          })}
        </ScrollView>
      </View>
    </ScrollView>
    {intro && selected && <GlassModal visible variant="dialog" dialogMaxWidth={800} onClose={()=>{stop();setIntro(false);}}>
      <View style={[styles.top,{justifyContent:'space-between'}]}>
        <Text style={{color:palette.ink,fontSize:25,fontFamily:FONT.serif,flexShrink:1}}>{selected.displayName}</Text>
        {pill('role-intro-close','关闭',()=>{stop();setIntro(false);})}
      </View>
      <ScrollView style={{maxHeight:height*.57}}>
        {completeCover && <Image source={completeCover} contentFit="contain" cachePolicy="memory-disk" style={{height:height*.4,width:'100%'}}
          onError={()=>setCoverFailed(true)}/>}
        {coverFailed && <Text style={{color:palette.ink2}}>封面暂时无法显示</Text>}
        <Text style={{fontFamily:FONT.serif,fontSize:19,lineHeight:34,color:palette.ink}}>{selected.publicDescription || '角色档案尚未公开。'}</Text>
      </ScrollView>
      {!admitted && claimButton('role-intro-claim')}
    </GlassModal>}
    {settings && <ReadingSheet visible {...wallpaper} onClose={()=>setSettings(false)}/>}
    {mySeat && <RoleSheet visible onClose={()=>setMySeat(false)}/>}
  </View>;
}

const styles = StyleSheet.create({
  top:{flexDirection:'row',alignItems:'center',gap:SPACE[3]},
  center:{alignItems:'center',justifyContent:'center'},
  pill:{minHeight:SHAPE.androidTouch,paddingHorizontal:SPACE[5],borderRadius:SHAPE.cap,borderWidth:SHAPE.rim,alignItems:'center',justifyContent:'center'},
});
