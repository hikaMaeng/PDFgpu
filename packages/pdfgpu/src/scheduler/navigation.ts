export const SETTLE_MS = 400;
const SEEK_MS = 100;
const FAST_MS = 350;

export interface NavigationView {
  activePage: number;
  visiblePages: readonly number[];
  pageCount: number;
}

/** Distances start at the two visible edges, including a cover or partial spread. */
export class NavigationPlan {
  private last?: number;
  private changedAt = -Infinity;
  private direction = 0;
  private fast = false;
  private jump = false;
  private seekUntil = 0;
  private settleAt = 0;
  private idle = true;
  private pages: number[] = [];

  constructor(private readonly radius: number) {}

  update(view: NavigationView, now: number) {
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

  private rebuild(view: NavigationView, now: number) {
    this.idle = now >= this.settleAt;
    const dir = this.idle ? 0 : this.direction;
    const ahead = Math.min(this.radius, this.idle ? 4 : this.jump ? 2 : this.fast ? 12 : 6);
    const behind = Math.min(this.radius, this.idle ? 4 : 2);
    const low = Math.min(...view.visiblePages);
    const high = Math.max(...view.visiblePages);
    const pages: number[] = [];
    for (let i = 1; i <= ahead; i++) {
      const next = dir < 0 ? low - i : high + i;
      const previous = dir < 0 ? high + i : low - i;
      if (next >= 0 && next < view.pageCount) pages.push(next);
      if (!dir && i <= behind && previous >= 0 && previous < view.pageCount) pages.push(previous);
    }
    if (dir) {
      const back = [];
      for (let i = 1; i <= behind; i++) {
        const page = dir < 0 ? high + i : low - i;
        if (page >= 0 && page < view.pageCount) back.push(page);
      }
      pages.splice(Math.max(2, view.visiblePages.length), 0, ...back);
    }
    this.pages = pages;
  }

  candidates(view: NavigationView, now: number): readonly number[] {
    if (!this.idle && now >= this.settleAt) this.rebuild(view, now);
    return now < this.seekUntil ? [] : this.pages;
  }

  nextWake(now: number) {
    return this.seekUntil > now ? this.seekUntil : this.settleAt > now ? this.settleAt : Infinity;
  }

  get moving() { return !this.idle; }

  rank(page: number) { return this.pages.indexOf(page); }
}
