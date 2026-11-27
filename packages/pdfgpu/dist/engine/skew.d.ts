export declare const MIN_DESKEW_DEGREES = 0.15;
/** Estimates clockwise skew in a display-oriented RGBx raster. Zero includes insufficient evidence. */
export declare function estimatePageSkew(pixels: Uint8Array | Uint8ClampedArray, width: number, height: number): number;
