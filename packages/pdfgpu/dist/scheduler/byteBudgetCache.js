const DEFAULT_MAX_BYTES = 192 * 1024 * 1024;
function estimateBytes(width, height) {
    return width * height * 4;
}
function closeBitmap(source) {
    if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
        source.close();
    }
}
export class RasterCache {
    constructor(options = {}) {
        this.entriesMap = new Map();
        this.byPage = new Map();
        this.bytesUsed = 0;
        this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
        this.onRelease = options.onRelease;
    }
    /** Releases downstream resources for `source`, then frees the bitmap. */
    releaseSource(source) {
        this.onRelease?.(source);
        closeBitmap(source);
    }
    getBytesBudget() {
        return this.maxBytes;
    }
    get usedBytes() {
        return this.bytesUsed;
    }
    canFit(bytes, keepKeys) {
        if (bytes > this.maxBytes)
            return false;
        let available = this.maxBytes - this.bytesUsed;
        if (available >= bytes)
            return true;
        for (const entry of this.entriesMap.values()) {
            if (keepKeys.has(entry.key))
                continue;
            available += entry.bytes;
            if (available >= bytes)
                return true;
        }
        return false;
    }
    has(key) {
        return this.entriesMap.has(key);
    }
    get(key) {
        const entry = this.entriesMap.get(key);
        if (!entry)
            return undefined;
        this.entriesMap.delete(key);
        this.entriesMap.set(key, entry);
        return entry;
    }
    set(entry, protectedKeys = new Set()) {
        const bytes = estimateBytes(entry.width, entry.height);
        // Never retain a new protected bitmap that cannot coexist with the pinned set.
        const prior = this.entriesMap.get(entry.key);
        if (protectedKeys.has(entry.key) && !this.canFit(bytes - (prior?.bytes ?? 0), protectedKeys)) {
            if (prior?.source !== entry.source)
                this.releaseSource(entry.source);
            return;
        }
        const normalized = {
            key: entry.key,
            kind: entry.kind,
            pageIndex: entry.pageIndex,
            dpi: entry.dpi,
            tileX: entry.tileX,
            tileY: entry.tileY,
            tileWidth: entry.tileWidth,
            tileHeight: entry.tileHeight,
            width: entry.width,
            height: entry.height,
            sourceWidth: entry.sourceWidth ?? entry.width,
            sourceHeight: entry.sourceHeight ?? entry.height,
            dpiRounded: entry.dpiRounded ?? entry.dpi,
            source: entry.source,
            bytes
        };
        const existing = prior;
        if (existing) {
            this.bytesUsed -= existing.bytes;
            if (existing.source !== normalized.source) {
                this.releaseSource(existing.source);
            }
            this.entriesMap.delete(entry.key);
        }
        this.entriesMap.set(entry.key, normalized);
        if (existing && existing.pageIndex !== entry.pageIndex)
            this.removePageEntry(existing);
        let page = this.byPage.get(entry.pageIndex);
        if (!page)
            this.byPage.set(entry.pageIndex, page = new Map());
        page.set(entry.key, normalized);
        this.bytesUsed += bytes;
        this.evict(protectedKeys);
    }
    delete(key) {
        const entry = this.entriesMap.get(key);
        if (!entry)
            return;
        this.entriesMap.delete(key);
        this.removePageEntry(entry);
        this.bytesUsed -= entry.bytes;
        this.releaseSource(entry.source);
    }
    removePageEntry(entry) {
        const page = this.byPage.get(entry.pageIndex);
        if (!page)
            return;
        page.delete(entry.key);
        if (!page.size)
            this.byPage.delete(entry.pageIndex);
    }
    pageEntries(pageIndex) {
        return this.byPage.get(pageIndex)?.values() ?? [];
    }
    keys() {
        return [...this.entriesMap.keys()];
    }
    values() {
        return [...this.entriesMap.values()];
    }
    entries() {
        return this.values();
    }
    /**
     * Enforces the byte budget while protecting `keepKeys`. Despite the name,
     * this does NOT remove every entry outside `keepKeys`: below budget it is a
     * no-op, and above budget it evicts least-recently-used unprotected entries
     * until the cache fits again (or only protected entries remain).
     *
     * Callers can retain offscreen rasters for a return visit while the budget
     * has room. `onRelease` ties each GPU texture's lifetime to its raster.
     */
    prune(keepKeys) {
        this.evict(keepKeys);
    }
    clear() {
        const sources = [...this.entriesMap.values()].map((entry) => entry.source);
        this.entriesMap.clear();
        this.byPage.clear();
        this.bytesUsed = 0;
        for (const source of sources) {
            this.releaseSource(source);
        }
    }
    evict(keepKeys) {
        if (this.bytesUsed <= this.maxBytes)
            return;
        for (const key of this.entriesMap.keys()) {
            if (keepKeys.has(key))
                continue;
            this.delete(key);
            if (this.bytesUsed <= this.maxBytes)
                return;
        }
    }
}
export function cacheKey(parts) {
    return `${parts.kind}/${parts.pageIndex}/${Math.round(parts.dpiBucket)}/${parts.tileX}/${parts.tileY}`;
}
