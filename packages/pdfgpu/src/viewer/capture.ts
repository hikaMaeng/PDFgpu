import type { PdfGpuAbsoluteRect, PdfTileRenderRequest } from '../types.js';

export function captureTile(
  pageIndex: number, dpi: number, rect: PdfGpuAbsoluteRect, pageWidthPts: number, pageHeightPts: number, signal?: AbortSignal,
): PdfTileRenderRequest {
  const scale = dpi / 72;
  const width = Math.max(1, Math.round(pageWidthPts * scale));
  const height = Math.max(1, Math.round(pageHeightPts * scale));
  const { sx, sy, sw, sh } = captureSourceRect(rect, { width, height }, pageWidthPts, pageHeightPts);
  // Keep one adjacent pixel for the canvas sampler, including under deskew rotation.
  const tileX = Math.max(0, Math.floor(sx) - 1);
  const tileY = Math.max(0, Math.floor(sy) - 1);
  const tileWidth = Math.min(width, Math.ceil(sx + sw) + 1) - tileX;
  const tileHeight = Math.min(height, Math.ceil(sy + sh) + 1) - tileY;
  return { pageIndex, dpi, tileX, tileY, tileWidth, tileHeight, signal };
}

/**
 * Source rectangle, in the raster's own pixels, for a capture region given in
 * PDF points.
 *
 * Internal helper (not re-exported from the package entry). The raster's
 * pixels-per-point is measured from the raster itself rather than assumed
 * from the dpi that was requested, because a provider may return a different
 * resolution: the bundled demo server answers every preview request at
 * 96 DPI. Assuming the requested dpi crops the wrong region in that case.
 */
export function captureSourceRect(
  rect: { x: number; y: number; width: number; height: number },
  raster: { width: number; height: number },
  pageWidthPts: number,
  pageHeightPts: number
): { sx: number; sy: number; sw: number; sh: number } {
  const pxPerPtX = raster.width / Math.max(1e-6, pageWidthPts);
  const pxPerPtY = raster.height / Math.max(1e-6, pageHeightPts);
  return {
    sx: rect.x * pxPerPtX,
    sy: rect.y * pxPerPtY,
    sw: Math.max(1, rect.width * pxPerPtX),
    sh: Math.max(1, rect.height * pxPerPtY)
  };
}
