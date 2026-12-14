import type { ConnectionHealth } from '../data/appState';

export type ReaderState = {
  mode: 'cover' | 'single' | 'spread' | 'full' | 'sealed';
  portrait: boolean;
  finger: boolean;
  zoom: boolean;
  network: ConnectionHealth;
};

/** Role pages only. Preferences survive a visit to a sealed leaf but never enable ink there. */
export function readerDecision(s: ReaderState, pencilKit: boolean) {
  const full = s.mode === 'full';
  const sealed = s.mode === 'sealed';
  const spread = s.mode === 'spread';
  const cover = s.mode === 'cover';
  const finger = full && s.finger;
  const zoom = full && s.zoom;
  const writable = !sealed && !cover;
  const history = writable && (full || pencilKit);
  const move = zoom ? 'pan-to-edge' : 'turn';
  return {
    finger,
    writable,
    tap: sealed ? 'ignore' : finger ? 'ink' : spread ? 'turn-spread' : cover ? 'first-page'
      : !full ? 'expand' : zoom && !pencilKit ? 'reset' : 'toolbar',
    sideTapIfEnabled: s.mode === 'single' && s.portrait ? 'turn' : 'as-center',
    oneDrag: sealed ? 'previous' : finger ? 'ink' : spread ? 'turn-spread' : move,
    twoDrag: finger ? move : 'ignore',
    twoTap: history ? 'undo' : 'ignore',
    threeTap: history ? 'redo' : 'ignore',
    pinchIn: sealed || spread ? 'ignore' : !full ? 'book' : zoom ? 'shrink' : 'clamp',
    pinchOut: sealed || cover ? 'ignore' : spread ? 'single' : full ? 'zoom' : 'expand',
    hold: sealed ? (s.network === 'offline' ? 'retry-later' : 'request') : finger ? 'straighten' : 'default',
    stylus: writable ? 'ink' : 'ignore',
    panPointers: finger ? 2 : 1,
    nativeOuterSwipe: sealed || (full && !finger && !zoom),
  } as const;
}
