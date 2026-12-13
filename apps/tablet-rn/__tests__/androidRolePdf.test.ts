import { androidRolePdfHtml, prepareAndroidRolePdf } from '../src/data/androidRolePdf';

const pages = [
  { contentType: 'image/png', base64: 'AAA' },
  { contentType: 'image/jpeg', base64: 'BBB' },
];

test('Android PDF keeps all source images in order', async () => {
  const html = androidRolePdfHtml(pages);
  expect(html.match(/class="page"/g)).toHaveLength(2);
  expect(html.indexOf('base64,AAA')).toBeLessThan(html.indexOf('base64,BBB'));
  const print = jest.fn(async () => ({ uri: 'file:///test.pdf', numberOfPages: 2 }));
  const discard = jest.fn();
  await expect(prepareAndroidRolePdf(pages, print, discard)).resolves.toBe('file:///test.pdf');
  expect(print).toHaveBeenCalledWith({ html, width: 612, height: 792 });
  expect(discard).not.toHaveBeenCalled();
});

test('Android PDF rejects and discards output with wrong page count', async () => {
  const discard = jest.fn();
  await expect(prepareAndroidRolePdf(pages, async () => ({ uri: 'file:///bad.pdf', numberOfPages: 3 }), discard)).rejects.toThrow('PDF 页数不一致');
  expect(discard).toHaveBeenCalledWith('file:///bad.pdf');
});

test('批注层按原稿归一化坐标同时保留笔和手指的已完成笔画，不污染相邻页', () => {
  const html = androidRolePdfHtml([{ ...pages[0]!, strokes: [
    { tool: 'pen', color: '#012345', width: 0.006, points: [{ x: 0.25, y: 0.5 }, { x: 0.75, y: 1 }] },
    { tool: 'highlighter', color: 'rgba(0, 0, 0, 0.35)', width: 0.03, points: [{ x: 0.4, y: 0.8 }] },
  ] }, pages[1]!]);
  expect(html.match(/<svg /g)).toHaveLength(1);
  expect(html).toContain('0.25,0.5 0.75,1');
  expect(html).toContain('rgba(0, 0, 0, 0.35)');
  expect(html).toContain('<circle');
  expect(html.indexOf('</svg>')).toBeLessThan(html.indexOf('base64,BBB'));
});
