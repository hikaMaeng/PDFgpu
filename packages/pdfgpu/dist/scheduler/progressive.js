import { previewTask } from './queue.js';
import { NavigationPlan, SETTLE_MS } from './navigation.js';
const clock = {
    now: () => performance.now(),
    wake(callback, delay) {
        const timer = setTimeout(callback, delay);
        return () => clearTimeout(timer);
    },
};
/** Holds the latest view and one actual in-flight request per slot. */
export class ProgressiveRasterScheduler {
    constructor(host, time = clock) {
        this.host = host;
        this.time = time;
        this.document = 0;
        this.detailAfter = 0;
        this.pumping = false;
        this.running = new Map();
        this.failedPreviews = new Set();
        this.failedDetails = new Set();
        this.previewBytes = new Map();
        this.pump = () => {
            const view = this.view;
            if (this.pumping || !view?.visiblePages.length)
                return;
            this.pumping = true;
            try {
                const slots = this.host.slots();
                for (const slot of slots) {
                    if (!this.available(slot))
                        continue;
                    const page = view.visiblePages.find((pageIndex) => this.needs(previewTask(pageIndex)));
                    const task = page === undefined ? undefined : previewTask(page);
                    if (!task)
                        break;
                    this.start(slot, task);
                }
                const now = this.time.now();
                const candidates = this.plan.candidates(view, now);
                if (now >= this.detailAfter)
                    this.advanceDetail(view, slots);
                this.advancePrefetch(view, slots, candidates);
                this.cancelWake?.();
                const nextWake = Math.min(this.detailAfter > now ? this.detailAfter : Infinity, this.plan.nextWake(now));
                this.cancelWake = nextWake < Infinity ? this.time.wake(this.pump, nextWake - now) : undefined;
            }
            finally {
                this.pumping = false;
            }
        };
        this.plan = new NavigationPlan(host.prefetchRadius);
    }
    prefetchRank(page) { return this.plan.rank(page); }
    invalidate(moved = false) {
        this.view = undefined;
        this.tilePlan = undefined;
        this.failedDetails.clear();
        this.detailAfter = this.time.now() + (moved ? SETTLE_MS : 200);
        this.cancelWake?.();
        this.cancelWake = undefined;
    }
    reset() {
        this.invalidate();
        this.document += 1;
        this.plan = new NavigationPlan(this.host.prefetchRadius);
        this.failedPreviews.clear();
        this.previewBytes.clear();
        for (const work of this.running.values())
            work.controller?.abort();
    }
    update(view) {
        this.plan.update(view, this.time.now());
        this.view = view;
        this.cancelObsoleteWork(view);
        this.pump();
    }
    previewFailed(pageIndex) {
        return this.failedPreviews.has(pageIndex);
    }
    invalidateDetailTiles() {
        this.tilePlan = undefined;
    }
    available(slot) {
        return slot.available && !this.running.has(slot.id);
    }
    needs(task) {
        if (this.host.has(task))
            return false;
        const failed = task.kind === 'preview' ? this.previewFailed(task.pageIndex) : this.failedDetails.has(task.key);
        return !failed && !this.isRunning(task.key);
    }
    isRunning(key) {
        for (const work of this.running.values()) {
            if (work.document === this.document && work.task.key === key)
                return true;
        }
        return false;
    }
    advanceDetail(view, slots) {
        const slot = slots.find(candidate => candidate.role === 'detail' && this.available(candidate))
            ?? slots.find(candidate => this.available(candidate));
        if (!slot || Array.from(this.running.values()).some(work => work.document === this.document && work.task.kind === 'detail' && this.detailPlan(view).keys.has(work.task.key)))
            return;
        const { pendingByPage } = this.detailPlan(view);
        for (const [pageIndex, pending] of pendingByPage) {
            if (!this.previewFailed(pageIndex) && !this.host.has(previewTask(pageIndex)))
                continue;
            for (const tile of pending) {
                if (this.host.has(tile) || this.failedDetails.has(tile.key)) {
                    pending.delete(tile);
                    continue;
                }
                if (this.isRunning(tile.key))
                    continue;
                this.start(slot, tile);
                return;
            }
            if (!pending.size)
                pendingByPage.delete(pageIndex);
        }
    }
    detailPlan(view) {
        if (!this.tilePlan) {
            const pendingByPage = new Map();
            const keys = new Set();
            for (const tile of view.detailTiles()) {
                let pending = pendingByPage.get(tile.pageIndex);
                if (!pending)
                    pendingByPage.set(tile.pageIndex, pending = new Set());
                pending.add(tile);
                keys.add(tile.key);
            }
            this.tilePlan = { pendingByPage, keys };
        }
        return this.tilePlan;
    }
    advancePrefetch(view, slots, candidates) {
        const pending = view.visiblePages.some(page => !this.previewFailed(page) && !this.host.has(previewTask(page)));
        if (pending && (!this.plan.moving || slots.length < 3 || view.visiblePages.some(page => this.needs(previewTask(page)))))
            return;
        // Keep capacity for an urgent turn. A single worker can speculate only while idle.
        const free = slots.filter(slot => this.available(slot));
        const limit = Math.max(1, Math.min(2, slots.length - 1));
        let budget = pending ? 1 : limit;
        for (const { task } of this.running.values()) {
            if (task.kind === 'preview' && !view.visiblePages.includes(task.pageIndex))
                budget--;
        }
        for (const page of candidates) {
            if (budget <= 0 || !free.length)
                break;
            const task = previewTask(page);
            if (!this.needs(task) || !this.host.canPrefetch(page, view.activePage, this.previewBytes.get(page)))
                continue;
            if (this.start(free.shift(), task))
                budget--;
        }
    }
    cancelObsoleteWork(view) {
        if (!this.host.abortStale)
            return;
        for (const work of this.running.values()) {
            if (work.document !== this.document || !work.controller)
                continue;
            const { task } = work;
            const wanted = task.kind === 'preview' ? view.visiblePages.includes(task.pageIndex) || this.plan.rank(task.pageIndex) >= 0
                : this.detailPlan(view).keys.has(task.key);
            if (!wanted)
                work.controller.abort();
        }
    }
    start(slot, task) {
        if (task.kind === 'preview' && this.host.previewDpi) {
            task = { ...task, dpi: this.host.previewDpi(task.pageIndex) };
        }
        const document = this.document;
        const controller = this.host.abortStale ? new AbortController() : undefined;
        let result;
        try {
            result = this.host.render(slot.id, task, controller?.signal);
        }
        catch (error) {
            result = Promise.reject(error);
        }
        if (!result)
            return false;
        this.running.set(slot.id, { document, task, controller });
        let accepted = false;
        void result.then((raster) => {
            if (document === this.document && !controller?.signal.aborted && !this.host.has(task)) {
                accepted = this.accept(task, raster);
                if (accepted)
                    return;
            }
            if (typeof ImageBitmap !== 'undefined' && raster.source instanceof ImageBitmap)
                raster.source.close();
        }, (error) => {
            if (document !== this.document || controller?.signal.aborted)
                return;
            // A failed worker doesn't make its page invalid. The next pump routes
            // the same key on another live slot.
            if (!this.host.slots().some(({ id }) => id === slot.id))
                return;
            if (task.kind === 'preview')
                this.failedPreviews.add(task.pageIndex);
            else if (this.view && this.detailPlan(this.view).keys.has(task.key))
                this.failedDetails.add(task.key);
            this.host.failed(error);
        }).finally(() => {
            this.running.delete(slot.id);
            if (document === this.document)
                this.host.changed(task, accepted);
            this.pump();
        });
        return true;
    }
    accept(task, raster) {
        const view = this.view;
        if (task.kind === 'detail') {
            if (!view || !this.detailPlan(view).keys.has(task.key))
                return false;
            if (this.host.cache(task, raster))
                return true;
            this.failedDetails.add(task.key);
            return false;
        }
        const anchor = view?.activePage;
        if (view?.visiblePages.includes(task.pageIndex)) {
            if (this.host.cache(task, raster))
                return true;
            if (this.host.previewDpi && task.dpi > this.host.previewDpi(task.pageIndex))
                return false;
            // An oversized response from a provider ignoring DPI must not spin the queue.
            this.failedPreviews.add(task.pageIndex);
            return false;
        }
        if (anchor === undefined || this.plan.rank(task.pageIndex) < 0)
            return false;
        const accepted = this.host.cache(task, raster, anchor);
        if (!accepted)
            this.previewBytes.set(task.pageIndex, raster.width * raster.height * 4);
        return accepted;
    }
}
