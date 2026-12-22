import React from 'react';
import type { Tone } from '../v3/Reader';
import { Settings } from '../v3/Settings';

export type ReadingLayoutMode = 'orig' | 'fit' | 'two';
export type ThemePrefMode = 'night' | 'day' | 'sys';
export type PaperToneMode = 'orig' | 'eye' | 'nr';
export type FlipPrefMode = 'swipe' | 'tap';
export type GlassPrefMode = 'clear' | 'regular' | 'solid';

export interface ReadingSettingsModalProps {
  visible: boolean;
  layout: ReadingLayoutMode;
  onChangeLayout: (layout: ReadingLayoutMode) => void;
  two?: boolean;
  onChangeTwo?: (two: boolean) => void;
  themeMode: ThemePrefMode;
  onChangeThemeMode: (mode: ThemePrefMode) => void;
  paperTone: PaperToneMode;
  onChangePaperTone: (tone: PaperToneMode) => void;
  v3Tone?: Tone;
  onChangeV3Tone?: (tone: Tone) => void;
  flipMode: FlipPrefMode;
  onChangeFlipMode: (mode: FlipPrefMode) => void;
  turn?: 'book' | 'swap';
  onChangeTurn?: (turn: 'book' | 'swap') => void;
  tapToFlip?: boolean;
  onChangeTapToFlip?: (on: boolean) => void;
  trim?: boolean;
  onChangeTrim?: (on: boolean) => void;
  finger?: boolean;
  onChangeFinger?: (on: boolean) => void;
  motion?: { on: boolean; locked?: boolean; onChange: (on: boolean) => void };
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

const noop = () => {};

/** 设置弹窗薄转接层：统一渲染第三版 Settings，保证每个页面打开的设置完全一致。 */
export function ReadingSettingsModal(p: ReadingSettingsModalProps) {
  const tone: Tone = p.v3Tone ?? (p.paperTone === 'nr' ? 'night' : p.paperTone);
  const two = p.two ?? (p.layout !== 'fit');
  const tapToFlip = p.tapToFlip ?? (p.flipMode === 'tap');
  const records = p.onExportLeaderboard || p.onExportData
    ? {
        busy: p.sharing,
        onList: p.onExportLeaderboard ?? noop,
        onData: p.onExportData ?? noop,
      }
    : null;
  const reset = p.onFactoryReset
    ? {
        busy: p.factoryResetBusy,
        onReset: () => { void p.onFactoryReset?.(); },
      }
    : null;

  return (
    <Settings
      visible={p.visible}
      onClose={p.onClose}
      tone={tone}
      onTone={next => {
        if (p.onChangeV3Tone) p.onChangeV3Tone(next);
        else p.onChangePaperTone(next === 'night' ? 'nr' : next === 'eye' ? 'eye' : 'orig');
      }}
      two={two}
      onTwo={next => {
        if (p.onChangeTwo) p.onChangeTwo(next);
        else p.onChangeLayout(next ? 'two' : 'fit');
      }}
      turn={p.turn ?? 'book'}
      onTurn={p.onChangeTurn ?? noop}
      tapToFlip={tapToFlip}
      onTapToFlip={next => {
        if (p.onChangeTapToFlip) p.onChangeTapToFlip(next);
        else p.onChangeFlipMode(next ? 'tap' : 'swipe');
      }}
      trim={p.trim ?? true}
      onTrim={p.onChangeTrim ?? noop}
      finger={p.finger ?? false}
      onFinger={p.onChangeFinger ?? noop}
      motion={p.motion ?? { on: true, onChange: noop }}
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
        error: p.wallpaperError ?? null,
        onPick: p.onPickWallpaper,
        onReset: p.onResetWallpaper,
      }}
      records={records}
      onPlay={p.onOpenMinigames}
      reset={reset}
    />
  );
}
