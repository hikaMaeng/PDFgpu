export type PdfImageSource = ImageBitmap | HTMLCanvasElement | HTMLImageElement;
export type PdfGpuBackend = 'webgpu' | 'unsupported' | 'error';
export type PdfGpuCapabilities = PdfGpuBackend;
export interface PdfRasterResult {
    source: PdfImageSource;
    width: number;
    height: number;
    dpi: number;
    pageIndex: number;
    kind: 'preview' | 'detail';
    /** Estimated clockwise rotation in the original preview. Zero also represents insufficient scan evidence. */
    skewDegrees?: number;
    tileX?: number;
    tileY?: number;
    tileWidth?: number;
    tileHeight?: number;
}
export interface PdfPageManifest {
    index: number;
    widthPts: number;
    heightPts: number;
    rotation: number;
}
export interface PdfDocumentManifest {
    pageCount: number;
    pages: PdfPageManifest[];
    documentId?: string;
    sourceDpi?: number;
}
export interface PdfPreviewRenderRequest {
    pageIndex: number;
    /** Optional full-page raster DPI used by deterministic capture flows. */
    dpi?: number;
    /** Request scan skew measurement as preview metadata. The raster pixels stay in source coordinates. */
    detectSkew?: boolean;
    signal?: AbortSignal;
}
export interface PdfTileRenderRequest {
    pageIndex: number;
    dpi: number;
    tileX: number;
    tileY: number;
    tileWidth: number;
    tileHeight: number;
    signal?: AbortSignal;
}
export type PdfDocumentSource = string | URL | ArrayBuffer | Uint8Array | Blob | File;
export type PdfRasterProviderKind = 'in-memory' | 'webapi' | 'websocket';
export type PdfGpuViewMode = 'single' | 'spread';
export type PdfGpuSpreadPlacement = 'first-left' | 'first-right';
/**
 * How two-page spread rows are formed.
 * - 'alone' (default): page 1 on its own row, then (2,3), (4,5), ...
 * - 'paired': (1,2), (3,4), ... ; `spreadPlacement` is ignored and page 1 is
 *   always the left page.
 */
export type PdfGpuSpreadPairing = 'alone' | 'paired';
export type PdfGpuFitMode = 'none' | 'width' | 'height' | 'page';
export type PdfGpuScrollMode = 'continuous' | 'page';
export type PdfGpuLoadPhase = 'idle' | 'opening' | 'rendering' | 'ready' | 'error';
/** Display color settings for PDF page rasters. */
export interface PdfGpuColorAdjustments {
    /** Invert all three RGB channels before adjusting brightness. Defaults to false. */
    invert?: boolean;
    /** Amount added to each normalized RGB channel after inversion. Range: -1 through 1. Defaults to 0. */
    brightness?: number;
    /** Scale around mid-gray after brightness. Range: 0 through 2. Defaults to 1. */
    contrast?: number;
    /** Scale the distance from luminance after contrast. Range: 0 through 2. Defaults to 1. */
    saturation?: number;
}
/** Resolved, immutable display color settings. */
export type PdfGpuColorAdjustmentState = Readonly<Required<PdfGpuColorAdjustments>>;
export interface PdfLoadProgress {
    loadedBytes: number;
    totalBytes?: number;
    ratio?: number;
}
export type PdfLoadProgressListener = (progress: PdfLoadProgress) => void;
export interface PdfRasterProvider {
    open(source: PdfDocumentSource, onProgress?: PdfLoadProgressListener): Promise<PdfDocumentManifest>;
    renderPreview(request: PdfPreviewRenderRequest): Promise<PdfRasterResult>;
    renderTile(request: PdfTileRenderRequest): Promise<PdfRasterResult>;
    /** Optional source-region rasterization at the requested DPI for high-resolution capture. */
    renderRegion?(request: PdfTileRenderRequest): Promise<PdfRasterResult>;
    dispose(): void | Promise<void>;
    readonly kind?: PdfRasterProviderKind;
    readonly endpoint?: string;
    readonly queueDepth?: number;
    /** Skip speculative requests that would wait on transport. */
    canPrefetchPage?(pageIndex: number): boolean;
    subscribePrefetchReady?(listener: () => void): () => void;
}
export type PdfDocumentEngine = PdfRasterProvider;
export interface PdfGpuViewerOptions {
    container: HTMLElement;
    provider: PdfRasterProvider;
    engine?: PdfDocumentEngine;
    providerKind?: PdfRasterProviderKind;
    viewMode?: PdfGpuViewMode;
    spreadPlacement?: PdfGpuSpreadPlacement;
    /** Spread row formation; default 'alone'. */
    spreadPairing?: PdfGpuSpreadPairing;
    fitMode?: PdfGpuFitMode;
    scrollMode?: PdfGpuScrollMode;
    initialZoom?: number;
    minZoom?: number;
    maxZoom?: number;
    overscanPages?: number;
    pageGap?: number;
    spreadGap?: number;
    detailDpi?: number;
    /**
     * Device pixel ratio for the composited canvas backing store. Frame and tile
     * coordinates stay in CSS pixels. Defaults to `window.devicePixelRatio`
     * (or 1 outside a browser) and follows display and zoom changes. The ratio
     * is lowered when a backing side would exceed 8192 pixels.
     */
    pixelRatio?: number;
    /** Expose the container background outside the PDF pages. Defaults to false. */
    transparentBackground?: boolean;
    /** Initial WebGPU page color settings. */
    colorAdjustments?: PdfGpuColorAdjustments;
    /** Correct small skew on PDFium scan pages as their previews arrive. Defaults to false. */
    deskew?: boolean;
}
export interface PdfGpuViewerState {
    backend: PdfGpuBackend;
    zoom: number;
    pageCount: number;
    provider: PdfRasterProviderKind;
    engine: PdfRasterProviderKind | 'pdfium';
    endpoint?: string;
    viewMode: PdfGpuViewMode;
    spreadPlacement: PdfGpuSpreadPlacement;
    spreadPairing: PdfGpuSpreadPairing;
    fitMode: PdfGpuFitMode;
    scrollMode: PdfGpuScrollMode;
    queueDepth: number;
    renderQuality: 'idle' | 'preview' | 'detail';
    detailDpi: number;
    /** Configured page color settings. The viewer applies these when backend is 'webgpu'. */
    colorAdjustments?: PdfGpuColorAdjustmentState;
    deskew?: boolean;
    visiblePages: number[];
    loading: boolean;
    loadPhase: PdfGpuLoadPhase;
    loadProgress: number;
    loadProgressDeterminate: boolean;
    loadedPages: number;
    loadPageCount: number;
    error: string | null;
    activePage?: number;
}
export interface PdfGpuPresentedFrame {
    /** Monotonic for this controller, across document loads. */
    frameId: number;
    /** One-based lead page of the current view. */
    activePage: number;
    /** Zero-based pages with a preview raster in the submitted WebGPU frame. */
    paintedPageIndices: readonly number[];
}
export interface PdfGpuViewerController extends PdfGpuCaptureController {
    load(source: PdfDocumentSource, options?: {
        initialPage?: number;
    }): Promise<void>;
    subscribePresentedFrame(listener: (frame: PdfGpuPresentedFrame) => void): () => void;
    setZoom(value: number): void;
    zoomIn(): void;
    zoomOut(): void;
    setViewMode(mode: PdfGpuViewMode, fitMode?: PdfGpuFitMode): void;
    setSpreadPlacement(placement: PdfGpuSpreadPlacement): void;
    /**
     * Switches spread row formation at runtime. The view lands on the row that
     * holds the current page (alone (2,3) -> paired (1,2)); listeners are notified.
     */
    setSpreadPairing(pairing: PdfGpuSpreadPairing): void;
    setFitMode(mode: PdfGpuFitMode): void;
    setScrollMode(mode: PdfGpuScrollMode): void;
    setDetailDpi(dpi: number): void;
    /** Updates the provided WebGPU page color settings and schedules a repaint. */
    setColorAdjustments(update: PdfGpuColorAdjustments): void;
    /** Changes scan correction without reopening the document. */
    setDeskew(enabled: boolean): void;
    fitWidth(): void;
    fitHeight(): void;
    fitPage(): void;
    scrollToPage(index: number): void;
    /** Maps top-left-origin, display-oriented PDF points to viewport CSS pixels. */
    getPageTransform(pageIndex: number): PdfGpuPageTransform | undefined;
    projectOverlays(overlays: PdfGpuOverlayItem[]): PdfGpuOverlayProjection[];
    getState(): PdfGpuViewerState;
    subscribe(listener: (state: PdfGpuViewerState) => void): () => void;
    /** Runs on viewport-coordinate changes independently of the reader state snapshot. */
    subscribeViewport(listener: () => void): () => void;
    dispose(): void;
}
export type PdfGpuAbsoluteRect = {
    x: number;
    y: number;
    width: number;
    height: number;
};
export type PdfGpuScreenPoint = {
    x: number;
    y: number;
};
/** CSS/Canvas affine matrix: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export interface PdfGpuPageTransform {
    a: number;
    b: number;
    c: number;
    d: number;
    e: number;
    f: number;
}
export type PdfGpuCaptureErrorCode = 'high-resolution-not-ready' | 'invalid-coordinates' | 'capture-too-small';
export declare class PdfGpuCaptureError extends Error {
    readonly code: PdfGpuCaptureErrorCode;
    constructor(code: PdfGpuCaptureErrorCode, message: string);
}
export interface PdfGpuCaptureResult {
    pageIndex: number;
    rect: PdfGpuAbsoluteRect;
    imageBase64: string;
    mimeType: 'image/png' | 'image/webp';
    quality: 'high-resolution';
    dpi: number;
}
export interface PdfGpuCaptureController {
    captureRegion(start: PdfGpuScreenPoint, end: PdfGpuScreenPoint, options?: {
        minSize?: number;
        signal?: AbortSignal;
    }): Promise<PdfGpuCaptureResult>;
}
export interface PdfGpuOverlayItem {
    pageIndex: number;
    rect: PdfGpuAbsoluteRect;
    borderColor: string;
    fillColor?: string;
    fillOpacity?: number;
    comment?: string;
}
export interface PdfGpuOverlayProjection {
    pageIndex: number;
    left: number;
    top: number;
    width: number;
    height: number;
    /** Apply this rotation to the projected rectangle around the given viewport point. */
    rotation?: {
        radians: number;
        centerX: number;
        centerY: number;
    };
    borderColor: string;
    fillColor?: string;
    fillOpacity?: number;
    comment?: string;
}
