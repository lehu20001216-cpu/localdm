import React from 'react';
import type { Tone } from '../v3/Reader';
import { Settings } from '../v3/Settings';

export type ReadingLayoutMode = 'one' | 'orig' | 'fit' | 'two';
export type ThemePrefMode = 'night' | 'day' | 'sys';
export type PaperToneMode = 'orig' | 'eye' | 'soft' | 'night' | 'nr';
export type FlipPrefMode = 'swipe' | 'tap';
export type GlassPrefMode = 'clear' | 'regular' | 'solid';

export interface ReadingSettingsModalProps {
  visible: boolean;
  layout: ReadingLayoutMode;
  onChangeLayout: (layout: ReadingLayoutMode) => void;
  two?: boolean;
  onChangeTwo?: (two: boolean) => void;
  turn?: 'book' | 'swap';
  onChangeTurn?: (turn: 'book' | 'swap') => void;
  tapToFlip?: boolean;
  onChangeTapToFlip?: (on: boolean) => void;
  trim?: boolean;
  onChangeTrim?: (on: boolean) => void;
  finger?: boolean;
  onChangeFinger?: (on: boolean) => void;
  motion?: { on: boolean; locked?: boolean; onChange: (on: boolean) => void };
  themeMode: ThemePrefMode;
  onChangeThemeMode: (mode: ThemePrefMode) => void;
  paperTone: PaperToneMode;
  onChangePaperTone: (tone: PaperToneMode) => void;
  flipMode: FlipPrefMode;
  onChangeFlipMode: (mode: FlipPrefMode) => void;
  glass: GlassPrefMode;
  onChangeGlass: (glass: GlassPrefMode) => void;
  offlineStatusText?: string;
  wallpaperUri?: string | null;
  wallpaperError?: string | null;
  wallpaperBusy?: boolean;
  offlineBusy?: boolean;
  canCheck?: boolean;
  sharing?: boolean;
  onPickWallpaper?: () => void;
  onResetWallpaper?: () => void;
  onCheckOffline?: () => void;
  onCancelOffline?: () => void;
  onClearOffline?: () => void;
  onExportLeaderboard?: () => void;
  onExportData?: () => void;
  onOpenMinigames?: () => void;
  factoryResetBusy?: boolean;
  onFactoryReset?: () => void | Promise<void>;
  initialExpanded?: boolean;
  onClose: () => void;
}

function toV3Tone(tone: PaperToneMode): Tone {
  if (tone === 'nr' || tone === 'night') return 'night';
  if (tone === 'eye' || tone === 'soft') return tone;
  return 'orig';
}

/** 第三版设置面板（t44）的薄接线壳，供读本与其余各屏复用。 */
export function ReadingSettingsModal(p: ReadingSettingsModalProps) {
  const two = p.two ?? (p.layout !== 'one' && p.layout !== 'fit');
  const tapToFlip = p.tapToFlip ?? p.flipMode === 'tap';
  return (
    <Settings
      visible={p.visible}
      onClose={p.onClose}
      tone={toV3Tone(p.paperTone)}
      onTone={tone => p.onChangePaperTone(tone)}
      two={two}
      onTwo={next => {
        if (p.onChangeTwo) p.onChangeTwo(next);
        else p.onChangeLayout(next ? 'two' : 'one');
      }}
      turn={p.turn ?? 'book'}
      onTurn={turn => p.onChangeTurn?.(turn)}
      tapToFlip={tapToFlip}
      onTapToFlip={on => {
        if (p.onChangeTapToFlip) p.onChangeTapToFlip(on);
        else p.onChangeFlipMode(on ? 'tap' : 'swipe');
      }}
      trim={p.trim ?? true}
      onTrim={on => p.onChangeTrim?.(on)}
      finger={p.finger ?? false}
      onFinger={on => p.onChangeFinger?.(on)}
      motion={p.motion ?? { on: true, onChange: () => {} }}
      theme={p.themeMode}
      onTheme={p.onChangeThemeMode}
      glass={p.glass}
      onGlass={p.onChangeGlass}
      offline={{
        text: p.offlineStatusText ?? '都存好了',
        busy: p.offlineBusy,
        onCheck: p.canCheck === false ? undefined : p.onCheckOffline,
        onCancel: p.onCancelOffline ?? p.onCheckOffline,
        onClear: p.onClearOffline,
      }}
      wallpaper={{
        uri: p.wallpaperUri ?? null,
        busy: p.wallpaperBusy,
        error: p.wallpaperError,
        onPick: p.onPickWallpaper,
        onReset: p.onResetWallpaper,
      }}
      records={p.onExportLeaderboard && p.onExportData
        ? { busy: p.sharing, onList: p.onExportLeaderboard, onData: p.onExportData }
        : null}
      onPlay={p.onOpenMinigames}
      reset={p.onFactoryReset
        ? { busy: p.factoryResetBusy, onReset: () => { void p.onFactoryReset?.(); } }
        : null}
    />
  );
}
