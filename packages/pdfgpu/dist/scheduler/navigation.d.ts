export declare const SETTLE_MS = 400;
export interface NavigationView {
    activePage: number;
    visiblePages: readonly number[];
    pageCount: number;
}
/** Distances start at the two visible edges, including a cover or partial spread. */
export declare class NavigationPlan {
    private readonly radius;
    private last?;
    private changedAt;
    private direction;
    private fast;
    private jump;
    private seekUntil;
    private settleAt;
    private idle;
    private pages;
    constructor(radius: number);
    update(view: NavigationView, now: number): void;
    private rebuild;
    candidates(view: NavigationView, now: number): readonly number[];
    nextWake(now: number): number;
    get moving(): boolean;
    rank(page: number): number;
}
