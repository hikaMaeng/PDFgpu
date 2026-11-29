import type { LayoutMetrics, PositionedPage } from '../layout/layout.js';
import type { PdfGpuAbsoluteRect, PdfGpuOverlayItem, PdfGpuOverlayProjection } from '../types.js';

export type PdfPageRect = { x: number; y: number; width: number; height: number };
export type ViewportPoint = { x: number; y: number };
export type PdfPageAbsoluteSize = { width: number; height: number };

export function viewportToPageRect(page: PositionedPage, start: ViewportPoint, end: ViewportPoint, scrollTop: number): PdfPageRect {
  const left = Math.max(page.left, Math.min(start.x, end.x));
  const right = Math.min(page.left + page.width, Math.max(start.x, end.x));
  const top = Math.max(page.top, Math.min(start.y + scrollTop, end.y + scrollTop));
  const bottom = Math.min(page.top + page.height, Math.max(start.y + scrollTop, end.y + scrollTop));
  return { x: Math.max(0, left - page.left) / page.width, y: Math.max(0, top - page.top) / page.height, width: Math.max(0, right - left) / page.width, height: Math.max(0, bottom - top) / page.height };
}

export function pageRectToViewportRect(page: PositionedPage, rect: PdfPageRect, scrollTop: number) {
  return { left: page.left + rect.x * page.width, top: page.top + rect.y * page.height - scrollTop, width: rect.width * page.width, height: rect.height * page.height };
}

export function findPageAtViewportPoint(layout: LayoutMetrics, point: ViewportPoint, scrollTop: number, scrollLeft = 0): PositionedPage | undefined {
  const documentX = point.x + scrollLeft;
  const documentY = point.y + scrollTop;
  return layout.pagePositions.find((page) => documentX >= page.left && documentX <= page.left + page.width && documentY >= page.top && documentY <= page.top + page.height);
}

export function projectOverlaysForVisiblePages(
  layout: LayoutMetrics, overlays: PdfGpuOverlayItem[], visiblePages: readonly number[], scrollTop: number,
  pageSizes: readonly PdfPageAbsoluteSize[] | ((pageIndex: number) => PdfPageAbsoluteSize | undefined),
  scrollLeft = 0,
): PdfGpuOverlayProjection[] {
  if (!overlays.length || !visiblePages.length) return [];
  const visible = new Set(visiblePages);
  return overlays.flatMap((item) => {
    if (!visible.has(item.pageIndex)) return [];
    const page = layout.pagePositions[item.pageIndex];
    const absoluteSize = typeof pageSizes === 'function' ? pageSizes(item.pageIndex) : pageSizes[item.pageIndex];
    if (!page || !absoluteSize || absoluteSize.width <= 0 || absoluteSize.height <= 0) return [];
    const normalized = {
      x: item.rect.x / absoluteSize.width,
      y: item.rect.y / absoluteSize.height,
      width: item.rect.width / absoluteSize.width,
      height: item.rect.height / absoluteSize.height,
    };
    const rect = pageRectToViewportRect(page, normalized, scrollTop);
    return [{
      pageIndex: item.pageIndex, ...rect, left: rect.left - scrollLeft,
      borderColor: item.borderColor, fillColor: item.fillColor, fillOpacity: item.fillOpacity, comment: item.comment,
    }];
  });
}

export function screenRectToAbsoluteRect(page: PositionedPage, start: ViewportPoint, end: ViewportPoint, scrollTop: number, pageWidth: number, pageHeight: number): PdfGpuAbsoluteRect {
  const normalized = viewportToPageRect(page, start, end, scrollTop);
  return { x: normalized.x * pageWidth, y: normalized.y * pageHeight, width: normalized.width * pageWidth, height: normalized.height * pageHeight };
}
