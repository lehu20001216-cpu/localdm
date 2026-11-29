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
