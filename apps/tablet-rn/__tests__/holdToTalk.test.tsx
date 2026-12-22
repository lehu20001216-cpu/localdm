/** 按住说：松手就问、滑走取消、点一下免按、排队说明、直接发录音。只看手势和发出去的东西，界面长什么样不管。 */
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { aheadText, HoldToTalkProvider, reviewMs } from '../src/screens/HoldToTalk';
import { holdZone, segAt, type HoldToTalkProps } from '../src/v3/HoldToTalk';
import { useHoldMic, type MicHandlers } from '../src/v3/mic';

let mockApp: any;
let mockVoice: any;
let mockOptions: any;
let mockLayer: HoldToTalkProps | null;
jest.mock('../src/data/AppStateContext', () => ({ useAppState: () => mockApp }));
jest.mock('../src/data/useVoiceRecorderController', () => ({
  isRecordingSaved: () => true,
  useVoiceRecorderController: (options: any) => { mockOptions = options; return mockVoice; },
}));
jest.mock('../src/data/api', () => ({ nextRecordingSequence: async () => 7 }));
jest.mock('../src/data/pageImages', () => ({ seatImageSource: () => null }));
jest.mock('../src/screens/V2Screen', () => ({ V2Screen: ({ children }: any) => children }));
jest.mock('../src/v3/theme', () => ({ useV3: () => ({ h: 834, w: 1194, tall: false, left: 0, bottom: 0 }), RAIL_TALL: 96 }));
jest.mock('../src/v3/HoldToTalk', () => ({
  ...jest.requireActual('../src/v3/HoldToTalk'),
  HoldToTalk: (props: any) => { mockLayer = props; return null; },
}));
jest.mock('../src/v3/kit', () => ({}));
jest.mock('../src/v2-pages/kitExtra', () => ({}));
jest.mock('../src/components/androidSystemUi', () => ({}));
jest.mock('react-native-reanimated', () => ({ __esModule: true, default: {} }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'rec-1' }));
jest.mock('expo-haptics', () => ({
  impactAsync: async () => {}, notificationAsync: async () => {}, selectionAsync: async () => {},
  ImpactFeedbackStyle: { Medium: 'medium' }, NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('react-native', () => ({ Platform: { OS: 'ios' }, StyleSheet: { create: (s: object) => s } }));

let root: Root;
let dom: JSDOM;
let mic: MicHandlers | null;
const Catch = () => { mic = useHoldMic(); return null; };
const draw = () => act(async () => root.render(<HoldToTalkProvider><Catch /></HoldToTalkProvider>));
const run = (f: () => void) => act(async () => { f(); await Promise.resolve(); });
const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const identity = () => ({ api: mockApp.api, sessionId: 's1', generation: 1, roleId: 'r1', epoch: 0 });
const MIC = [44, 784] as const;

/** 录音真的开始了，和控制器一样把序号交回来 */
const recording = async () => { await run(() => { mockVoice = { ...mockVoice, voiceMode: 'recording' }; mockOptions.onRecordStarted(identity(), 7); }); await draw(); };
/** 松手后听出了这句话 */
const heard = (text: string, saved = true) => {
  mockVoice.stopVoice.mockImplementation(async () => { mockVoice = { ...mockVoice, voiceMode: 'idle' }; mockOptions.onCommit({ before: '', after: text, serverRecordingSaved: saved, identity: identity() }); });
};

beforeEach(async () => {
  jest.useFakeTimers();
  dom = new JSDOM('<div id="root"></div>');
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(dom.window.document.getElementById('root')!);
  mockLayer = null;
  mockVoice = { voiceMode: 'idle', voiceBusy: false, secs: 0, startVoice: jest.fn(async () => { await new Promise(r => setTimeout(r, 50)); }), stopVoice: jest.fn(async () => {}), cancelVoice: jest.fn(async () => {}) };
  mockApp = {
    online: true, hostBusy: false, hostMentionOnly: false, hostAsking: [], sessionId: 's1', generation: 1, myRoleId: 'r1', taskIdentityEpoch: 0,
    myRole: { displayName: '甲' }, catalog: { roles: [] },
    api: { notifySpeechStarted: jest.fn(async () => {}), notifySpeechEnded: jest.fn(async () => {}), postAudio: jest.fn() },
    say: jest.fn(async () => ({ ok: true, message: '已发送' })), select: jest.fn(), prefillComposer: jest.fn(),
  };
  await draw();
});
afterEach(async () => { await run(() => mockLayer?.onMode('text')); await act(async () => root.unmount()); dom.window.close(); jest.useRealTimers(); });

test('按住、松手，写成字停一下再发，然后到「说」那一页', async () => {
  heard('门是谁开的');
  await run(() => mic!.onDown(...MIC));
  expect(mockVoice.startVoice).toHaveBeenCalledTimes(1);
  await recording();
  await wait(1000);
  await run(() => mic!.onUp());
  expect(mockLayer).toMatchObject({ phase: 'review', text: '门是谁开的' });
  expect(mockApp.say).not.toHaveBeenCalled();
  await wait(reviewMs('门是谁开的') + 10);
  expect(mockApp.say).toHaveBeenCalledWith('门是谁开的', undefined);
  expect(mockApp.select).toHaveBeenCalledWith('talk');
});

test('往上滑再松手就不问；滑回来还能接着说', async () => {
  await run(() => mic!.onDown(...MIC));
  await recording();
  await run(() => mic!.onMove(44, 600));
  expect(mockLayer!.away).toBe(true);
  await run(() => mic!.onMove(44, 780));
  expect(mockLayer!.away).toBe(false);
  await run(() => mic!.onMove(44, 600));
  await wait(1000);
  await run(() => mic!.onUp());
  expect(mockVoice.cancelVoice).toHaveBeenCalled();
  expect(mockVoice.stopVoice).not.toHaveBeenCalled();
});

test('只点了一下就不用一直按着，再点一下才结束', async () => {
  heard('嗯');
  await run(() => mic!.onDown(...MIC));
  await recording();
  await run(() => mic!.onUp());
  expect(mockLayer!.free).toBe(true);
  expect(mockVoice.stopVoice).not.toHaveBeenCalled();
  await run(() => mic!.onToggle());
  expect(mockLayer!.phase).toBe('review');
});

test('手指滑到「直接发录音」上，发出去时带原声，识别也交给电脑', async () => {
  heard('听我说');
  const seg = segAt({ h: 834, tall: false, left: 0, bottom: 0 });
  await run(() => mic!.onDown(...MIC));
  await recording();
  await run(() => mic!.onMove(seg.left + 150, seg.top + 20));
  expect(mockLayer!.mode).toBe('voice');
  expect(mockOptions.keepRecording()).toBe(true);
  await wait(1000);
  await run(() => mic!.onUp());
  await wait(5010);
  expect(mockApp.say).toHaveBeenCalledWith('听我说', { recordingId: 'rec-1', recordingSeq: 7 });
});

test('没发出去时话还在，能再发一次，也能拿去改', async () => {
  heard('那盏灯呢');
  mockApp.say.mockResolvedValueOnce({ ok: false, message: '发得太快了' });
  mockApp.hostMentionOnly = true;
  await run(() => mic!.onDown(...MIC));
  await recording();
  await wait(1000);
  await run(() => mic!.onUp());
  await wait(5010);
  expect(mockApp.say.mock.calls[0][0]).toBe('@主持人 那盏灯呢');
  expect(mockLayer).toMatchObject({ phase: 'fail', text: '那盏灯呢', problem: '发得太快了' });
  await wait(20_000);
  expect(mockApp.say).toHaveBeenCalledTimes(1);
  await run(() => mockLayer!.onEdit());
  expect(mockApp.prefillComposer).toHaveBeenCalledWith(expect.objectContaining({ target: 'talk', text: '那盏灯呢' }));
});

test('没听清说一声，提示还在时可以直接再按；断线时不录', async () => {
  await run(() => mic!.onDown(...MIC));
  await recording();
  await wait(1000);
  await run(() => mic!.onUp());
  expect(mockLayer!.phase).toBe('fail');
  mockVoice = { ...mockVoice, voiceMode: 'idle' };
  await draw();
  await run(() => mic!.onDown(...MIC));
  expect(mockLayer!.phase).toBe('listen');
  expect(mockVoice.startVoice).toHaveBeenCalledTimes(2);
  await run(() => mockLayer!.onCancel());
  mockApp.online = false;
  await draw();
  await run(() => mic!.onDown(...MIC));
  expect(mockLayer!.text).toContain('断开');
  expect(mockVoice.startVoice).toHaveBeenCalledTimes(2);
});

test('读屏点开始、点结束，写好后等他自己发', async () => {
  heard('我想看卷宗');
  await run(() => mic!.onToggle());
  await recording();
  await run(() => mic!.onToggle());
  expect(mockLayer).toMatchObject({ phase: 'review', sendIn: null });
  await wait(20_000);
  expect(mockApp.say).not.toHaveBeenCalled();
});

test('没认领角色时没有话筒', async () => {
  mockApp.myRoleId = null;
  await draw();
  expect(mic).toBeNull();
});

test('写明前面是谁', () => {
  expect(aheadText([], '甲', false)).toBeNull();
  expect(aheadText([], '甲', true)!.text).toBe('主持人说完就轮到你');
  expect(aheadText(['乙'], '甲', true)!.text).toBe('乙先问的，说完就轮到你');
  expect(aheadText(['乙', '甲', '丙'], '甲', true)!.text).toBe('前面有乙、丙，说完就轮到你');
  expect(aheadText(['乙', '丙', '丁', '戊'], '甲', true)!.text).toBe('前面有乙、丙、丁等 4 人，说完就轮到你');
  expect(aheadText(['甲'], '甲', true)!.text).toBe('你上一句还没答完，这句排在后面');
});

test('滑动落点', () => {
  const seg = segAt({ h: 834, tall: false, left: 0, bottom: 0 }), from = { x: 44, y: 784 };
  expect(holdZone(from, { x: 50, y: 720 }, seg)).toBe('stay');
  expect(holdZone(from, { x: 44, y: 690 }, seg)).toBe('away');
  expect(holdZone(from, { x: seg.left + 20, y: seg.top + 20 }, seg)).toBe('text');
  expect(holdZone(from, { x: seg.left + 120, y: seg.top + 20 }, seg)).toBe('voice');
  expect(holdZone(from, { x: seg.left + 120, y: seg.top - 80 }, seg)).toBe('away');
});
