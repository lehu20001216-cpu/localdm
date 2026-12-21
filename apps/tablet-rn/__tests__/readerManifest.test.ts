import { parsePublicReaderManifest, parseReaderManifest } from '../src/data/readerManifest';

describe('readerManifest contentBox parsing', () => {
  test('parseReaderManifest 保留合法 contentBox，忽略缺失与非法值', () => {
    const valid = { x: 0.1, y: 0.05, width: 0.8, height: 0.9 };
    const parsed = parseReaderManifest({
      roleId: 'r1',
      items: [
        { path: '/tablet/role/source/1', version: 'v1', size: 100, contentBox: valid },
        { path: '/tablet/role/source/2', version: 'v2', size: 100 },
        { path: '/tablet/role/source/3', version: 'v3', size: 100, contentBox: { x: 0.6, y: 0, width: 0.5, height: 1 } },
        { path: '/tablet/role/source/4', version: 'v4', size: 100, contentBox: { x: 0, y: -0.05, width: 1, height: 1 } },
        { path: '/tablet/role/source/5', version: 'v5', size: 100, contentBox: { x: 0, y: 0, width: 1, height: Number.NaN } },
      ],
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.items[0].contentBox).toEqual(valid);
    expect(parsed?.items[1].contentBox).toBeUndefined();
    expect(parsed?.items[2].contentBox).toBeUndefined();
    expect(parsed?.items[3].contentBox).toBeUndefined();
    expect(parsed?.items[4].contentBox).toBeUndefined();
  });

  test('parsePublicReaderManifest 保留手册页合法 contentBox 并忽略非法值', () => {
    const valid = { x: 0.12, y: 0.08, width: 0.76, height: 0.84 };
    const parsed = parsePublicReaderManifest({
      publicHandbookPageCount: 2,
      items: [
        { path: '/tablet/handbook/source/1', version: 'v1', size: 50, contentBox: valid },
        { path: '/tablet/handbook/source/2', version: 'v2', size: 50, contentBox: { x: 0, y: 0, width: 0, height: 1 } },
      ],
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.items[0].contentBox).toEqual(valid);
    expect(parsed?.items[1].contentBox).toBeUndefined();
  });
});
