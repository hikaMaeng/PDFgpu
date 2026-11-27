import type { PositionedPage } from '../layout/layout.js';
import type { ViewportBounds } from '../scheduler/queue.js';
import type { PdfGpuPageTransform, PdfGpuScreenPoint } from '../types.js';

export type Rect = { left: number; top: number; width: number; height: number };
export type PageRotation = {
  radians: number;
  centerX: number;
  centerY: number;
  cos: number;
  sin: number;
  clip: Rect;
};

/** The display rotation is the inverse of the skew measured in the raster. */
export function pageRotation(page: Rect, scrollTop: number, degrees: number): PageRotation {
  const radians = -degrees * Math.PI / 180;
  const top = page.top - scrollTop;
  return {
    radians,
    centerX: page.left + page.width / 2,
    centerY: top + page.height / 2,
    cos: Math.cos(radians),
    sin: Math.sin(radians),
    clip: { left: page.left, top, width: page.width, height: page.height },
  };
}

export function rotatePoint(rotation: PageRotation, x: number, y: number): PdfGpuScreenPoint {
  const dx = x - rotation.centerX;
  const dy = y - rotation.centerY;
  return {
    x: rotation.centerX + dx * rotation.cos - dy * rotation.sin,
    y: rotation.centerY + dx * rotation.sin + dy * rotation.cos,
  };
}

export function sourceBounds(rotation: PageRotation, rect: Rect): Rect {
  const center = rotatePoint({ ...rotation, sin: -rotation.sin }, rect.left + rect.width / 2, rect.top + rect.height / 2);
  const sin = Math.abs(rotation.sin);
  const width = rect.width * rotation.cos + rect.height * sin;
  const height = rect.width * sin + rect.height * rotation.cos;
  return { left: center.x - width / 2, top: center.y - height / 2, width, height };
}

/** Conservative source-space bounds for tiles that can appear inside the visible page clip. */
export function sourceViewport(page: PositionedPage, viewport: ViewportBounds, degrees: number): ViewportBounds {
  if (!degrees) return viewport;
  const left = Math.max(viewport.left ?? 0, page.left);
  const top = Math.max(viewport.top, page.top);
  const right = Math.min((viewport.left ?? 0) + viewport.width, page.left + page.width);
  const bottom = Math.min(viewport.top + viewport.height, page.top + page.height);
  if (right <= left || bottom <= top) return { left, top, width: 0, height: 0 };
  const source = sourceBounds(pageRotation(page, 0, degrees), { left, top, width: right - left, height: bottom - top });
  // The scheduler's PDFium scale and the rounded page raster size can differ by a pixel.
  return { left: source.left - 1, top: source.top - 1, width: source.width + 2, height: source.height + 2 };
}

export function pageTransform(page: PositionedPage, widthPts: number, heightPts: number, scrollTop: number, degrees: number): PdfGpuPageTransform {
  const scaleX = page.width / widthPts;
  const scaleY = page.height / heightPts;
  if (!degrees) return { a: scaleX, b: 0, c: 0, d: scaleY, e: page.left, f: page.top - scrollTop };
  const rotation = pageRotation(page, scrollTop, degrees);
  const origin = rotatePoint(rotation, page.left, page.top - scrollTop);
  return {
    a: rotation.cos * scaleX,
    b: rotation.sin * scaleX,
    c: -rotation.sin * scaleY,
    d: rotation.cos * scaleY,
    e: origin.x,
    f: origin.y,
  };
}
