const STRIP_COUNT = 8;
const BAND_COUNT = 3;
const MIN_CORRELATION = 0.55;
const MAX_SKEW = 3;
export const MIN_DESKEW_DEGREES = 0.15;
/** Estimates clockwise skew in a display-oriented RGBx raster. Zero includes insufficient evidence. */
export function estimatePageSkew(pixels, width, height) {
    const step = Math.max(2, Math.ceil(Math.max(width / 864, height / 1216)));
    const rows = Math.floor(height / step);
    const marginX = Math.round(width * 0.05);
    const marginY = Math.round(rows * 0.055);
    const columns = Math.floor((width - 2 * marginX) / (STRIP_COUNT * step));
    if (columns < 8 || rows < 65)
        return 0;
    const stripWidth = columns * step;
    const maxRange = Math.tan(MAX_SKEW * Math.PI / 180);
    const lagMargin = Math.ceil((STRIP_COUNT - 1) * stripWidth * maxRange / step) + 3;
    const firstRow = marginY + lagMargin;
    const lastRow = rows - marginY - lagMargin;
    if (lastRow - firstRow < BAND_COUNT * 12)
        return 0;
    const stride = width * 4;
    const ink = new Float32Array(rows);
    const profiles = Array.from({ length: STRIP_COUNT }, (_, strip) => {
        ink.fill(0);
        for (let row = marginY; row < rows - marginY; row++) {
            const start = row * step * stride + (marginX + strip * stripWidth) * 4;
            let sum = 0;
            for (let column = 0; column < columns; column++) {
                const near = start + column * step * 4;
                const far = near + (step - 1) * stride;
                const red = pixels[near] + pixels[far];
                const green = pixels[near + 1] + pixels[far + 1];
                const blue = pixels[near + 2] + pixels[far + 2];
                const darkness = 215 - ((77 * red + 150 * green + 29 * blue) >> 9);
                if (darkness > 0)
                    sum += darkness;
            }
            ink[row] = sum / columns;
        }
        const gradient = new Float32Array(rows);
        for (let row = marginY + 2; row < rows - marginY - 2; row++) {
            gradient[row] = ink[row + 2] + 2 * ink[row + 1] - 2 * ink[row - 1] - ink[row - 2];
        }
        return gradient;
    });
    const votes = [];
    const scores = new Float64Array(2 * lagMargin + 1);
    for (let band = 0; band < BAND_COUNT; band++) {
        const from = firstRow + Math.floor((lastRow - firstRow) * band / BAND_COUNT);
        const to = firstRow + Math.floor((lastRow - firstRow) * (band + 1) / BAND_COUNT);
        for (let left = 0; left < STRIP_COUNT - 3; left++) {
            const a = profiles[left];
            let energy = 0;
            for (let row = from; row < to; row++)
                energy += a[row] * a[row];
            if (energy < 2 * (to - from))
                continue;
            for (let right = left + 3; right < STRIP_COUNT; right++) {
                const b = profiles[right];
                const distance = (right - left) * stripWidth;
                const limit = Math.ceil(distance * maxRange / step);
                let peak = -1;
                let peakLag = 0;
                for (let lag = -limit; lag <= limit; lag++) {
                    let product = 0;
                    let shiftedEnergy = 0;
                    for (let row = from; row < to; row++) {
                        const value = b[row + lag];
                        product += a[row] * value;
                        shiftedEnergy += value * value;
                    }
                    const score = shiftedEnergy >= 2 * (to - from) ? product / Math.sqrt(energy * shiftedEnergy) : 0;
                    scores[lag + limit] = score;
                    if (score > peak) {
                        peak = score;
                        peakLag = lag;
                    }
                }
                if (peak < MIN_CORRELATION || Math.abs(peakLag) === limit)
                    continue;
                let other = -1;
                for (let lag = -limit; lag <= limit; lag++) {
                    if (Math.abs(lag - peakLag) > 2)
                        other = Math.max(other, scores[lag + limit]);
                }
                if (peak - other < 0.08)
                    continue;
                const lower = scores[peakLag + limit - 1];
                const upper = scores[peakLag + limit + 1];
                const curvature = 2 * (2 * peak - lower - upper);
                const fraction = curvature > 0 ? (upper - lower) / curvature : 0;
                const angle = Math.atan((peakLag + fraction) * step / distance) * 180 / Math.PI;
                if (Math.abs(angle) <= MAX_SKEW)
                    votes.push({ angle, weight: peak * distance, band });
            }
        }
    }
    return agreedSkew(votes);
}
function agreedSkew(votes) {
    if (votes.length < 4)
        return 0;
    votes.sort((a, b) => a.angle - b.angle);
    const total = votes.reduce((sum, vote) => sum + vote.weight, 0);
    let cumulative = 0;
    const median = votes.find((vote) => (cumulative += vote.weight) >= total / 2).angle;
    let angle = 0;
    let weight = 0;
    const bands = new Set();
    for (const vote of votes) {
        if (Math.abs(vote.angle - median) > 0.22)
            continue;
        bands.add(vote.band);
        angle += vote.angle * vote.weight;
        weight += vote.weight;
    }
    if (bands.size < 2 || weight < total * 0.65)
        return 0;
    // Reject another well-supported band when the skew varies down the page.
    for (let band = 0; band < BAND_COUNT; band++) {
        if (bands.has(band))
            continue;
        const dissent = votes.filter((vote) => vote.band === band);
        if (dissent.length >= 4)
            return 0;
    }
    const degrees = angle / weight;
    return Math.abs(degrees) >= MIN_DESKEW_DEGREES ? degrees : 0;
}
