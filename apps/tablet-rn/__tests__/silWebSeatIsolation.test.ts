import { Platform } from 'react-native';
import { TabletApi } from '../src/data/api';
import {
  getAllPrefKeys,
  getPref,
  removePref,
  resetMemoryKeyValueStore,
  resolveWebSeatId,
  setPref,
} from '../src/data/storage';

describe('SIL Web 多席位存储隔离与代理媒体头注入', () => {
  const origOs = Platform.OS;
  const origWindow = (globalThis as { window?: unknown }).window;

  function setWebLocation(search: string) {
    (Platform as { OS: string }).OS = 'web';
    (globalThis as { window?: unknown }).window = {
      location: { search, origin: 'http://127.0.0.1:8082', host: '127.0.0.1:8082', hostname: '127.0.0.1' },
    };
  }

  afterEach(() => {
    (Platform as { OS: string }).OS = origOs;
    if (origWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = origWindow;
    }
    TabletApi.resetMemoryCredentialsForTest();
    resetMemoryKeyValueStore();
  });

  test('按 ?seat=1 / ?seat=2 彻底隔离设备凭据、本地偏好与 key 列表', async () => {
    setWebLocation('?seat=1');
    expect(resolveWebSeatId()).toBe('1');
    const dev1 = await TabletApi.deviceId();
    const sec1 = await TabletApi.deviceSecret();
    await setPref('localdm.nightMode', 'dim');
    expect(await getAllPrefKeys()).toEqual(['device', 'device_secret', 'localdm.nightMode']);

    TabletApi.resetMemoryCredentialsForTest();
    setWebLocation('?seat=2');
    expect(resolveWebSeatId()).toBe('2');
    const dev2 = await TabletApi.deviceId();
    const sec2 = await TabletApi.deviceSecret();
    expect(dev2).not.toBe(dev1);
    expect(sec2).not.toBe(sec1);
    expect(await getPref('localdm.nightMode')).toBeNull();
    await setPref('localdm.nightMode', 'invert');

    setWebLocation('?seat=1');
    expect(await getPref('localdm.nightMode')).toBe('dim');
    await removePref('localdm.nightMode');
    expect(await getPref('localdm.nightMode')).toBeNull();

    setWebLocation('?seat=2');
    expect(await getPref('localdm.nightMode')).toBe('invert');
  });

  test('非法 seat 参数被忽略，避免存储键注入', () => {
    setWebLocation('?seat=../bad');
    expect(resolveWebSeatId()).toBeNull();
  });

  test('仅对已确认的本机反向代理源为图片和音频附加开发凭据参数', () => {
    setWebLocation('?seat=1');
    TabletApi.enableWebDevProxyOrigin('http://127.0.0.1:8082');

    const proxied = new TabletApi('http://127.0.0.1:8082/', 'dev1234567890abcdef', null, 'sec1234567890abcdef');
    const imgUrl = new URL(proxied.imageSource('/tablet/cards/c1/front').uri);
    expect(imgUrl.searchParams.get('__dm_dev_device')).toBe('dev1234567890abcdef');
    expect(imgUrl.searchParams.get('__dm_dev_secret')).toBe('sec1234567890abcdef');

    const audioUrl = new URL(proxied.audioSource('/tablet/audio/cue-1').uri);
    expect(audioUrl.searchParams.get('__dm_dev_device')).toBe('dev1234567890abcdef');

    const direct = new TabletApi('http://192.168.1.20:5188/', 'dev1234567890abcdef', null, 'sec1234567890abcdef');
    expect(direct.imageSource('/tablet/cards/c1/front').uri).toBe('http://192.168.1.20:5188/tablet/cards/c1/front');
    expect(direct.audioSource('/tablet/audio/cue-1').uri).toBe('http://192.168.1.20:5188/tablet/audio/cue-1');
  });
});
