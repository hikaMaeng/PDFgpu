export const SETTLE_MS = 400;
const SEEK_MS = 100;
const FAST_MS = 350;
/** Distances start at the two visible edges, including a cover or partial spread. */
export class NavigationPlan {
    constructor(radius) {
        this.radius = radius;
        this.changedAt = -Infinity;
        this.direction = 0;
        this.fast = false;
        this.jump = false;
        this.seekUntil = 0;
        this.settleAt = 0;
        this.idle = true;
        this.pages = [];
    }
    update(view, now) {
        const delta = view.activePage - (this.last ?? view.activePage);
        if (delta) {
            const distance = Math.abs(delta);
            this.jump = distance > Math.max(2, view.visiblePages.length);
            this.direction = this.jump ? 0 : Math.sign(delta);
            this.fast = now - this.changedAt <= FAST_MS;
            this.seekUntil = this.jump ? now + SEEK_MS : 0;
            this.settleAt = now + SETTLE_MS;
            this.changedAt = now;
        }
        this.last = view.activePage;
        this.rebuild(view, now);
    }
    rebuild(view, now) {
        this.idle = now >= this.settleAt;
        const dir = this.idle ? 0 : this.direction;
        const ahead = Math.min(this.radius, this.idle ? 4 : this.jump ? 2 : this.fast ? 12 : 6);
        const behind = Math.min(this.radius, this.idle ? 4 : 2);
        const low = Math.min(...view.visiblePages);
        const high = Math.max(...view.visiblePages);
        const pages = [];
        for (let i = 1; i <= ahead; i++) {
            const next = dir < 0 ? low - i : high + i;
            const previous = dir < 0 ? high + i : low - i;
            if (next >= 0 && next < view.pageCount)
                pages.push(next);
            if (!dir && i <= behind && previous >= 0 && previous < view.pageCount)
                pages.push(previous);
        }
        if (dir) {
            const back = [];
            for (let i = 1; i <= behind; i++) {
                const page = dir < 0 ? high + i : low - i;
                if (page >= 0 && page < view.pageCount)
                    back.push(page);
            }
            pages.splice(Math.max(2, view.visiblePages.length), 0, ...back);
        }
        this.pages = pages;
    }
    candidates(view, now) {
        if (!this.idle && now >= this.settleAt)
            this.rebuild(view, now);
        return now < this.seekUntil ? [] : this.pages;
    }
    nextWake(now) {
        return this.seekUntil > now ? this.seekUntil : this.settleAt > now ? this.settleAt : Infinity;
    }
    get moving() { return !this.idle; }
    rank(page) { return this.pages.indexOf(page); }
}
