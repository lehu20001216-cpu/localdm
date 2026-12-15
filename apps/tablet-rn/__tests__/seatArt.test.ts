import type { TabletApi } from '../src/data/api';
import { parseRole } from '../src/data/models';
import { seatArtImageSource } from '../src/data/pageImages';

describe('选角公开大图', () => {
  const key = 'b'.repeat(64);
  const headers = { 'X-Device': 'local' };
  const lookup = jest.fn((path: string) => ({ uri: path, headers }));
  const api = { imageSource: lookup } as unknown as TabletApi;
  beforeEach(() => lookup.mockClear());

  it('头像不齐时仍可单独加载已裁的大图，沿用认证会话', () => {
    const role = parseRole({ roleId: 'r', displayName: '甲', seatArtImageKey: key });
    expect(role.seatImage).toBeNull();
    expect(seatArtImageSource(api, role.seatArtImageKey)).toEqual({ uri: '/tablet/seat-image/' + key, headers });
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('无连接、旧目录、缺图和异常键不会请求任何图，不以头像或介绍原页代替', () => {
    expect(seatArtImageSource(null, key)).toBeNull();
    for (const candidate of [undefined, null, '', '../x', 'C'.repeat(64), key + '/x', key.slice(1)]) {
      const role = parseRole({ roleId: 'r', seatImage: key, publicImageUrl: 'page', seatArtImageKey: candidate });
      expect(role.seatImage).toBe(key);
      expect(role.seatArtImageKey).toBeNull();
      expect(seatArtImageSource(api, candidate)).toBeNull();
    }
    expect(lookup).not.toHaveBeenCalled();
  });
});
