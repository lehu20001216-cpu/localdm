import React, { createContext, useContext, useState, useSyncExternalStore } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebDialogContainer } from '../../../components/WebDialogContainer';
import { V2_LAYERS } from '../../../v2/layers';
import { Button, IconButton, T, Tap, TextTap } from '../../../v3/kit';
import { INK, MARK, SONG, useV3 } from '../../../v3/theme';
import { formatElapsedTime } from '../host/timer';
import { SIDE_GAP, SIDE_WIDTH, type BoardRoom } from './boardRoom';
import type { MinigameOverlays } from './useMinigameOverlays';

export interface MinigameElapsedStore {
  getSnapshot: () => number;
  subscribe: (listener: () => void) => () => void;
}

export const MinigameElapsedContext = createContext<MinigameElapsedStore | null>(null);

const noopSubscribe = () => () => {};

/** 走着的钟。只有它自己每秒重画，棋盘不动。 */
export const MinigameElapsedText = React.memo(function MinigameElapsedText({ fallbackElapsedMs, testID, style }: {
  fallbackElapsedMs: number; testID?: string; style?: StyleProp<TextStyle>;
}) {
  const store = useContext(MinigameElapsedContext);
  const read = store ? store.getSnapshot : () => fallbackElapsedMs;
  const ms = useSyncExternalStore(store ? store.subscribe : noopSubscribe, read, read);
  return <Text testID={testID} style={style}>{formatElapsedTime(ms).replace(/^0(?=\d:)/, '')}</Text>;
});

/** 去掉安全区以后能用的地方，棋盘按它算大小。 */
export function useGameViewport() {
  const { width, height } = useWindowDimensions();
  const inset = useSafeAreaInsets();
  return { viewportWidth: width - inset.left - inset.right, viewportHeight: height - inset.top - inset.bottom };
}

export interface GameResult {
  testID: string;
  title: string;
  detail?: string;
  action: string;
  actionTestID: string;
  onAction: () => void;
}

export interface GameFrameProps {
  /** testID 的前缀 */
  id: string;
  title: string;
  placement: BoardRoom['controlsPlacement'];
  pad: number;
  overlays: MinigameOverlays;
  elapsedMs: number;
  /** 代替大钟的那个数，比如得分 */
  headline?: React.ReactNode;
  /** 大数字下面那行，提示接在它后面 */
  status?: React.ReactNode;
  notice?: string | null;
  noticeTestID?: string;
  /** 一局完了，按键让位给它 */
  result?: GameResult | null;
  /** 更多菜单里这个游戏自己的几项 */
  menu?: React.ReactNode;
  help?: string;
  requireResetConfirm?: boolean;
  onExitToLobby: () => void;
  onResetGame: () => void;
  onReturnToMain: () => void;
  board: React.ReactNode;
  children?: React.ReactNode;
}

/** 每个小游戏的外框：横屏棋盘在左，标题、大钟、按键在右手边；竖屏标题在上、按键在下。 */
export function GameFrame({
  id, title, placement, pad, overlays, elapsedMs, headline, status, notice, noticeTestID, result, menu, help, requireResetConfirm = true,
  onExitToLobby, onResetGame, onReturnToMain, board, children,
}: GameFrameProps) {
  const { c } = useV3();
  const { top } = useSafeAreaInsets();
  const { isEffectivePaused, manualPaused, togglePause, canPause, menuOpen, setMenuOpen, helpOpen, setHelpOpen } = overlays;
  const side = placement === 'side', edge = Math.max(pad, 18);

  const name = <Text accessibilityRole="header" numberOfLines={1} style={[styles.name, { fontSize: side ? 30 : 26, color: c.fg }]}>{title}</Text>;
  const big = headline ?? <MinigameElapsedText testID="minigame-header-timer" fallbackElapsedMs={elapsedMs} style={[styles.big, !side && styles.bigInRow, { color: c.fg }]} />;
  const buttons = (
    <View style={styles.row}>
      <IconButton testID="minigame-header-more-btn" icon="more" label="更多" on={menuOpen} onPress={() => setMenuOpen(!menuOpen)} />
      <IconButton testID="minigame-header-main-btn" icon="x" label="关闭" onPress={onReturnToMain} />
    </View>
  );
  const under = (
    <View accessibilityLiveRegion="polite" style={styles.under}>
      {status}
      {!!notice && <T testID={noticeTestID} lines={2} style={{ flexShrink: 1, lineHeight: 23 }}>{notice}</T>}
    </View>
  );
  const controls = result ? (
    <View testID={result.testID} style={side ? { gap: 24 } : [styles.row, { justifyContent: 'space-between', minHeight: 72, gap: 20 }]}>
      <View style={{ flexShrink: 1 }}>
        <T song bold size={28}>{result.title}</T>
        {!!result.detail && <T dim={2} style={{ marginTop: 6 }}>{result.detail}</T>}
      </View>
      <Button testID={result.actionTestID} label={result.action} onPress={result.onAction} />
    </View>
  ) : children;
  const area = (
    <View style={{ flex: 1 }}>
      {board}
      {isEffectivePaused && canPause && (
        <View testID={`${id}-pause-overlay`} style={[StyleSheet.absoluteFill, styles.center, { zIndex: 1, backgroundColor: c.bg, gap: 26 }]}>
          <T song bold size={34}>停一下</T>
          {manualPaused && <Button testID={`${id}-resume-btn`} label="继续" onPress={togglePause} />}
        </View>
      )}
    </View>
  );

  return (
    <View testID={`${id}-game`} style={{ flex: 1, paddingTop: top, backgroundColor: c.bg }}>
      {side ? (
        <View style={{ flex: 1, flexDirection: 'row', padding: pad, gap: SIDE_GAP }}>
          {area}
          <View testID={`${id}-controls-side`} style={{ width: SIDE_WIDTH }}>
            <View style={styles.row}>{name}<View style={{ flex: 1 }} />{buttons}</View>
            <View style={{ marginTop: 12 }}>{big}</View>
            {under}
            <View style={{ flex: 1 }} />
            {controls}
          </View>
        </View>
      ) : (
        <>
          <View style={{ paddingHorizontal: edge, paddingTop: 12 }}>
            <View style={[styles.row, { gap: 18 }]}>{name}{big}<View style={{ flex: 1 }} />{buttons}</View>
            {under}
          </View>
          {area}
          <View testID={`${id}-controls-bottom`} style={{ paddingHorizontal: pad, paddingTop: 12, paddingBottom: 22 }}>{controls}</View>
        </>
      )}

      {menuOpen && (
        <View style={[StyleSheet.absoluteFill, styles.layer]}>
          <Pressable accessibilityLabel="收起菜单" onPress={() => setMenuOpen(false)} style={StyleSheet.absoluteFill} />
          <View testID="minigame-header-menu" style={[styles.menu, { top: top + (side ? pad + 54 : 66), right: edge, backgroundColor: c.sf }]}>
            {menu}
            <MenuItem testID="minigame-header-lobby-btn" label="换个游戏" onPress={() => { setMenuOpen(false); onExitToLobby(); }} />
            {canPause && <MenuItem testID="minigame-header-pause-btn" label={isEffectivePaused ? '继续' : '暂停'} onPress={() => { setMenuOpen(false); togglePause(); }} />}
            {!!help && <MenuItem testID="minigame-header-help-btn" label="玩法说明" onPress={() => { setMenuOpen(false); setHelpOpen(true); }} />}
            <ResetItem confirm={requireResetConfirm} onReset={() => { setMenuOpen(false); onResetGame(); }} />
          </View>
        </View>
      )}

      {helpOpen && !!help && (
        <WebDialogContainer visible onClose={() => setHelpOpen(false)} accessibilityLabel={`${title}怎么玩`} testID={`${id}-help-modal`} accessibilityViewIsModal style={[StyleSheet.absoluteFill, styles.layer, styles.center, { padding: 24 }]}>
          <Pressable accessibilityLabel="关闭玩法说明" onPress={() => setHelpOpen(false)} style={[StyleSheet.absoluteFill, { backgroundColor: c.veil }]} />
          <View style={[styles.help, { backgroundColor: c.sf }]}>
            <T song bold size={28}>{`${title}怎么玩`}</T>
            <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 14 }}>
              {help.split('\n').map(line => <T key={line} dim={2} size={17} style={{ lineHeight: 28 }}>{line}</T>)}
            </ScrollView>
            <Button testID={`${id}-help-close-btn`} label="知道了" onPress={() => setHelpOpen(false)} />
          </View>
        </WebDialogContainer>
      )}
    </View>
  );
}

export function MenuItem({ label, ...rest }: { label: string; testID?: string; onPress: () => void }) {
  return <Tap {...rest} accessibilityLabel={label} style={styles.item}><T size={17}>{label}</T></Tap>;
}

/** 会丢掉这一局的动作，先问一句。 */
export function MenuConfirm({ testID, yesTestID = `${testID}-yes`, noTestID = `${testID}-no`, ask, yes, onYes, onNo }: {
  testID: string; yesTestID?: string; noTestID?: string; ask: string; yes: string; onYes: () => void; onNo: () => void;
}) {
  const { c } = useV3();
  return (
    <View testID={`${testID}-box`} style={[styles.confirm, { backgroundColor: c.ln }]}>
      <T style={{ paddingHorizontal: 10 }}>{ask}</T>
      <View style={styles.row}>
        <TextTap testID={yesTestID} label={yes} bold onPress={onYes} />
        <TextTap testID={noTestID} label="算了" onPress={onNo} />
      </View>
    </View>
  );
}

function ResetItem({ confirm, onReset }: { confirm: boolean; onReset: () => void }) {
  const [asking, setAsking] = useState(false);
  return asking
    ? <MenuConfirm testID="minigame-header-reset" yesTestID="minigame-header-reset-confirm-btn" noTestID="minigame-header-reset-cancel-btn"
        ask="这一局不留了？" yes="重开" onYes={onReset} onNo={() => setAsking(false)} />
    : <MenuItem testID="minigame-header-reset-btn" label="重开" onPress={() => { if (confirm) setAsking(true); else onReset(); }} />;
}

/** 右手边的大按键，选中的涂荧光笔色。 */
export function Key({ on, height, faded, style, children, ...rest }: {
  on?: boolean; height: number; /** 用完了，还能点但淡下去 */ faded?: boolean; style?: StyleProp<ViewStyle>; children: (color: string) => React.ReactNode;
  testID?: string; accessibilityLabel: string; disabled?: boolean; onPress: () => void;
}) {
  const { c } = useV3();
  return (
    <Tap {...rest} accessibilityState={on === undefined ? undefined : { selected: on }}
      style={[styles.center, { height, borderRadius: Math.min(18, height * 0.24), backgroundColor: on ? MARK : c.sf }, style]}>
      <View style={[styles.center, faded && !on && { opacity: 0.35 }]}>{children(on ? INK : c.fg)}</View>
    </Tap>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  center: { alignItems: 'center', justifyContent: 'center' },
  name: { flexShrink: 1, fontFamily: SONG, fontWeight: '700', lineHeight: 44 },
  big: { fontFamily: SONG, fontWeight: '300', fontSize: 52, lineHeight: 66, fontVariant: ['tabular-nums'] },
  bigInRow: { fontSize: 30, lineHeight: 44 },
  under: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 16 },
  layer: { zIndex: V2_LAYERS.minigameBanner },
  menu: { position: 'absolute', width: 318, maxWidth: '92%', borderRadius: 20, padding: 10, boxShadow: '0 20px 60px rgba(0,0,0,.45)' },
  item: { minHeight: 50, paddingHorizontal: 14, borderRadius: 12, justifyContent: 'center' },
  confirm: { borderRadius: 14, paddingVertical: 12, paddingHorizontal: 4, marginVertical: 6, gap: 2 },
  help: { width: '100%', maxWidth: 600, maxHeight: '90%', borderRadius: 26, padding: 34, gap: 22 },
});

/** 大数字的样子，得分也用它 */
export const bigNumber = (side: boolean): StyleProp<TextStyle> => [styles.big, !side && styles.bigInRow];
