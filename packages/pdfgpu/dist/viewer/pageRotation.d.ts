import type { PositionedPage } from '../layout/layout.js';
import type { ViewportBounds } from '../scheduler/queue.js';
import type { PdfGpuPageTransform, PdfGpuScreenPoint } from '../types.js';
export type Rect = {
    left: number;
    top: number;
    width: number;
    height: number;
};
export type PageRotation = {
    radians: number;
    centerX: number;
    centerY: number;
    cos: number;
    sin: number;
    clip: Rect;
};
/** The display rotation is the inverse of the skew measured in the raster. */
export declare function pageRotation(page: Rect, scrollTop: number, degrees: number): PageRotation;
export declare function rotatePoint(rotation: PageRotation, x: number, y: number): PdfGpuScreenPoint;
export declare function sourceBounds(rotation: PageRotation, rect: Rect): Rect;
/** Conservative source-space bounds for tiles that can appear inside the visible page clip. */
export declare function sourceViewport(page: PositionedPage, viewport: ViewportBounds, degrees: number): ViewportBounds;
export declare function pageTransform(page: PositionedPage, widthPts: number, heightPts: number, scrollTop: number, degrees: number): PdfGpuPageTransform;
