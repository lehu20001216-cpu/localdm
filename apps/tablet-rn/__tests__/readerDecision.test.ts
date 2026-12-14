import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readerDecision, type ReaderState } from '../src/utils/readerDecision';

const modes = ['cover', 'single', 'spread', 'full', 'sealed'] as const;
const networks = ['online', 'suspected', 'offline'] as const;
const bits = [false, true];
const all: ReaderState[] = modes.flatMap(mode => networks.flatMap(network => bits.flatMap(portrait =>
  bits.flatMap(finger => bits.map(zoom => ({ mode, network, portrait, finger, zoom }))))));
const minimal: ReaderState[] = modes.flatMap((mode, i) => networks.map((network, j) => ({
  mode, network, portrait: Boolean((i ^ j) & 1), finger: Boolean(((i >> 1) ^ j) & 1),
  zoom: Boolean((i ^ (i >> 1) ^ j) & 1),
})));

function pairs(rows: ReaderState[]) {
  const values = new Set<string>();
  for (const row of rows) {
    const keys = Object.keys(row).sort() as (keyof ReaderState)[];
    keys.forEach((a, i) => keys.slice(i + 1).forEach(b =>
      values.add([a, row[a], b, row[b]].join('/'))));
  }
  return values;
}

it('attains the lower bound imposed by mode × network and covers every pair', () => {
  expect(all).toHaveLength(120);
  expect(minimal).toHaveLength(15);
  expect(pairs(minimal)).toEqual(pairs(all));
  expect(pairs(all).size).toBe(75);
});

it.each(bits)('assigns every gesture exactly once, including unreachable preferences; native=%s', native => {
  for (const s of all) {
    const d = readerDecision(s, native);
    const enabled = s.mode === 'full' && s.finger;
    expect(d.finger).toBe(enabled);
    expect(d.panPointers).toBe(enabled ? 2 : 1);
    expect(d.oneDrag === 'ink').toBe(enabled);
    expect(d.twoDrag === 'ignore').toBe(!enabled);
    expect(d.tap === 'ink').toBe(enabled);
    expect(d.stylus).toBe(['sealed', 'cover'].includes(s.mode) ? 'ignore' : 'ink');
    expect(d.twoTap).toBe(d.writable && (native || s.mode === 'full') ? 'undo' : 'ignore');
    expect(d.threeTap).toBe(d.twoTap === 'undo' ? 'redo' : 'ignore');
    if (s.mode === 'sealed') {
      expect(d.hold).toBe(s.network === 'offline' ? 'retry-later' : 'request');
      expect(d.oneDrag).toBe('previous');
      expect(d.pinchIn).toBe('ignore');
      expect(d.pinchOut).toBe('ignore');
    } else if (s.mode === 'full') {
      expect(enabled ? d.twoDrag : d.oneDrag).toBe(s.zoom ? 'pan-to-edge' : 'turn');
      expect(d.tap).toBe(enabled ? 'ink' : !native && s.zoom ? 'reset' : 'toolbar');
      expect(d.nativeOuterSwipe).toBe(!enabled && !s.zoom);
      expect(d.pinchIn).toBe(s.zoom ? 'shrink' : 'clamp');
    } else if (s.mode === 'spread') {
      expect(d.pinchOut).toBe('single');
      expect(d.oneDrag).toBe('turn-spread');
    } else {
      expect(d.pinchIn).toBe('book');
      expect(d.pinchOut).toBe(s.mode === 'cover' ? 'ignore' : 'expand');
      expect(d.sideTapIfEnabled).toBe(s.portrait && s.mode === 'single' ? 'turn' : 'as-center');
    }
    for (const v of Object.values(d)) expect(['boolean', 'string', 'number']).toContain(typeof v);
  }
});

it('guards the recognizer priority and rollback across the native bridge', () => {
  const swift = readFileSync(join(__dirname, '../modules/localdm-pencil-kit/ios/LocalDmPencilKitModule.swift'), 'utf8');
  for (const winner of ['doubleTap', 'longPress', 'undoTap', 'redoTap']) {
    expect(swift).toContain('singleTap.require(toFail: ' + winner + ')');
  }
  expect(swift).toContain('undoTap.require(toFail: redoTap)');
  expect(swift).toMatch(/rejectFingerSequence = true[\s\S]{1,660}applyCanonicalDrawing\(before\)/);
  expect(swift).toContain('guard abs(extra) > 60');
});
