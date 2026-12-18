import { Platform } from 'react-native';
import { PencilKitBridge, isNativePencilKitAvailable, type RolePageCropRect } from './nativeBridge';
import type { InkStroke, NotebookCropRect } from './readerNotes';

export interface CaptureReaderPageParams {
  sessionKey: string;
  roleKey: string;
  sourcePage: number;
  displayPage: number;
  imageUri?: string | null;
  sourceBase64?: string | null;
  strokes?: readonly InkStroke[];
  cropRect: NotebookCropRect;
  maxDimension?: number;
}

export interface CaptureReaderPageResult {
  imageDataUri: string;
  cropRect: NotebookCropRect;
  width: number;
  height: number;
  sourceLabel: string;
  usedNativeComposite: boolean;
}

export function normalizeCropRect(rect: NotebookCropRect): NotebookCropRect {
  const x = Math.min(0.96, Math.max(0, Number.isFinite(rect.x) ? rect.x : 0));
  const y = Math.min(0.96, Math.max(0, Number.isFinite(rect.y) ? rect.y : 0));
  const width = Math.min(1 - x, Math.max(0.04, Number.isFinite(rect.width) ? rect.width : 0.4));
  const height = Math.min(1 - y, Math.max(0.04, Number.isFinite(rect.height) ? rect.height : 0.25));
  return { x, y, width, height };
}

function buildFallbackSvgDataUri(
  displayPage: number,
  crop: NotebookCropRect,
  strokes: readonly InkStroke[],
  width: number,
  height: number,
): string {
  const strokePaths = strokes
    .map((stroke) => {
      if (!stroke.points.length) return '';
      const pts = stroke.points
        .map((pt) => {
          const sx = ((pt.x - crop.x) / crop.width) * width;
          const sy = ((pt.y - crop.y) / crop.height) * height;
          return `${sx.toFixed(1)},${sy.toFixed(1)}`;
        })
        .join(' ');
      const opacity = stroke.tool === 'highlighter' ? 0.35 : 0.92;
      const strokeW = Math.max(1.5, stroke.width * width * (stroke.tool === 'highlighter' ? 1.5 : 1));
      return `<polyline fill="none" stroke="${stroke.color}" stroke-opacity="${opacity}" stroke-width="${strokeW.toFixed(1)}" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/>`;
    })
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#f3f1ec"/><rect x="6" y="6" width="${width - 12}" height="${height - 12}" fill="none" stroke="#d5cfc2" stroke-width="1"/><text x="16" y="28" fill="#423b31" font-size="14" font-family="serif">角色本 第 ${displayPage} 页 截取片段</text>${strokePaths}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

async function renderWebCanvasCrop(
  imageUri: string,
  crop: NotebookCropRect,
  strokes: readonly InkStroke[],
  maxDimension: number,
): Promise<{ dataUri: string; width: number; height: number } | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('image-load-failed'));
      el.src = imageUri;
    });
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (natW <= 0 || natH <= 0) return null;

    const sx = Math.floor(crop.x * natW);
    const sy = Math.floor(crop.y * natH);
    const sw = Math.max(8, Math.ceil(crop.width * natW));
    const sh = Math.max(8, Math.ceil(crop.height * natH));
    const longest = Math.max(sw, sh);
    const ratio = longest > maxDimension ? maxDimension / longest : 1;
    const outW = Math.max(16, Math.round(sw * ratio));
    const outH = Math.max(16, Math.round(sh * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#f3f1ec';
    ctx.fillRect(0, 0, outW, outH);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

    // Draw JS fallback ink strokes over the cropped region
    for (const stroke of strokes) {
      if (stroke.points.length === 0) continue;
      ctx.save();
      ctx.beginPath();
      ctx.strokeStyle = stroke.color;
      ctx.globalAlpha = stroke.tool === 'highlighter' ? 0.35 : 0.95;
      ctx.lineWidth = Math.max(1.5, stroke.width * natW * ratio);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      stroke.points.forEach((pt, idx) => {
        const px = (pt.x * natW - sx) * ratio;
        const py = (pt.y * natH - sy) * ratio;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      ctx.restore();
    }

    const dataUri = canvas.toDataURL('image/jpeg', 0.78);
    if (!dataUri || dataUri === 'data:,') return null;
    return { dataUri, width: outW, height: outH };
  } catch {
    return null;
  }
}

/**
 * 复用原生 renderRolePdfPage（带裁切矩形）把「角色本原文页 + 本页已有笔迹」合成为压缩小图；
 * Web / 测试环境提供等价裁切合成降级。
 */
export async function captureReaderPageRegion(
  params: CaptureReaderPageParams,
): Promise<CaptureReaderPageResult> {
  const crop = normalizeCropRect(params.cropRect);
  const maxDimension = params.maxDimension ?? 480;
  const sourceLabel = `角色本 第 ${params.displayPage} 页`;
  const strokes = params.strokes ?? [];

  const targetAspect = Math.max(0.25, Math.min(4, (crop.width * 0.7071) / Math.max(0.01, crop.height)));
  const fallbackW = Math.round(targetAspect >= 1 ? Math.min(360, maxDimension) : Math.min(360, maxDimension * targetAspect));
  const fallbackH = Math.max(64, Math.round(fallbackW / targetAspect));

  if (Platform.OS === 'ios' && isNativePencilKitAvailable() && params.sourceBase64) {
    const nativeRect: RolePageCropRect = {
      x: crop.x,
      y: crop.y,
      width: crop.width,
      height: crop.height,
    };
    const croppedBase64 = await PencilKitBridge.renderRolePdfPageCropped(
      params.sessionKey,
      params.roleKey,
      params.sourcePage,
      params.sourceBase64,
      nativeRect,
      maxDimension,
    );
    if (croppedBase64) {
      return {
        imageDataUri: `data:image/jpeg;base64,${croppedBase64}`,
        cropRect: crop,
        width: fallbackW,
        height: fallbackH,
        sourceLabel,
        usedNativeComposite: true,
      };
    }
  }

  if (Platform.OS === 'web' && params.imageUri) {
    const rendered = await renderWebCanvasCrop(params.imageUri, crop, strokes, maxDimension);
    if (rendered) {
      return {
        imageDataUri: rendered.dataUri,
        cropRect: crop,
        width: rendered.width,
        height: rendered.height,
        sourceLabel,
        usedNativeComposite: false,
      };
    }
  }

  return {
    imageDataUri: buildFallbackSvgDataUri(params.displayPage, crop, strokes, fallbackW, fallbackH),
    cropRect: crop,
    width: fallbackW,
    height: fallbackH,
    sourceLabel,
    usedNativeComposite: false,
  };
}
