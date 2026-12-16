import type { PdfPage } from './rolePdfTask';
type PrintedPdf = { uri: string; numberOfPages: number };

const escapeAttr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function pageHtml(page: PdfPage): string {
  const image = `<img src="data:${escapeAttr(page.contentType)};base64,${escapeAttr(page.base64)}">`;
  if (!page.strokes?.length) return image;
  const marks = page.strokes.map(({ color, width, points, tool }) => {
    if ((tool !== 'pen' && tool !== 'highlighter') || !points.length) return '';
    if (!Number.isFinite(width) || width <= 0 ||
        !/^(?:#[\da-f]{3,8}|rgba?\([\d.,%\s]+\))$/i.test(color) ||
        !points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))) throw new Error('批注数据无效');
    if (points.length === 1) return `<circle cx="${points[0]!.x}" cy="${points[0]!.y}" r="${width / 2}" fill="${color}"/>`;
    const path = points.map(p => `${p.x},${p.y}`).join(' ');
    return `<polyline points="${path}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }).join('');
  // Place the normalized coordinates over the image, not the Letter sheet's margins.
  return `<div style="position:relative;max-width:100%">${image}<svg viewBox="0 0 1 1" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%">${marks}</svg></div>`;
}

/** One source image per Letter page; no forced break after the final image. */
export function androidRolePdfHtml(pages: readonly PdfPage[]): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page { size: letter; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
.page { width: 100%; height: 10.8in; display: flex; align-items: center; justify-content: center; break-inside: avoid; page-break-inside: avoid; }
.page + .page { break-before: page; page-break-before: always; }
img { display: block; max-width: 100%; max-height: 10.8in; object-fit: contain; }
</style></head><body>${pages.map(page => `<div class="page">${pageHtml(page)}</div>`).join('')}</body></html>`;
}

/** A mismatched print must never reach the sharing step. */
export async function prepareAndroidRolePdf(
  pages: readonly PdfPage[],
  print: (options: { html: string; width: number; height: number }) => Promise<PrintedPdf>,
  discard: (uri: string) => void,
): Promise<string> {
  if (pages.length === 0) {
    throw new Error('当前角色本没有可导出的原稿页');
  }
  const result = await print({ html: androidRolePdfHtml(pages), width: 612, height: 792 });
  if (result.numberOfPages !== pages.length) {
    try { discard(result.uri); } catch { /* best effort */ }
    throw new Error(`PDF 页数不一致：预计 ${pages.length} 页，实际 ${result.numberOfPages} 页`);
  }
  return result.uri;
}
