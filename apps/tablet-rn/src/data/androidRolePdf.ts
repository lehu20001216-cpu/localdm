type PdfPage = { contentType: string; base64: string };
type PrintedPdf = { uri: string; numberOfPages: number };

const escapeAttr = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One source image per Letter page; no forced break after the final image. */
export function androidRolePdfHtml(pages: readonly PdfPage[]): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page { size: letter; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
.page { width: 100%; height: 10.8in; display: flex; align-items: center; justify-content: center; break-inside: avoid; page-break-inside: avoid; }
.page + .page { break-before: page; page-break-before: always; }
img { display: block; max-width: 100%; max-height: 100%; object-fit: contain; }
</style></head><body>${pages.map(page => `<div class="page"><img src="data:${escapeAttr(page.contentType)};base64,${escapeAttr(page.base64)}"></div>`).join('')}</body></html>`;
}

/** A mismatched print must never reach the sharing step. */
export async function prepareAndroidRolePdf(
  pages: readonly PdfPage[],
  print: (options: { html: string; width: number; height: number }) => Promise<PrintedPdf>,
  discard: (uri: string) => void,
): Promise<string> {
  const result = await print({ html: androidRolePdfHtml(pages), width: 612, height: 792 });
  if (result.numberOfPages !== pages.length) {
    discard(result.uri);
    throw new Error(`PDF 页数不一致：预计 ${pages.length} 页，实际 ${result.numberOfPages} 页`);
  }
  return result.uri;
}
