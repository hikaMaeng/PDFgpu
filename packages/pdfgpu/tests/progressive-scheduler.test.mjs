import assert from 'node:assert/strict';
import { it } from 'node:test';
import { ProgressiveRasterScheduler } from '../dist/scheduler/progressive.js';
import { fitPreview, previewTask } from '../dist/scheduler/queue.js';

const FLUSH = () => new Promise(setImmediate);
const detailTask = (pageIndex, tileX = 0) => ({
  key: `detail/${pageIndex}/192/${tileX}/0`, kind: 'detail', pageIndex, dpi: 192,
  tileX, tileY: 0, tileWidth: 512, tileHeight: 512,
});

function setup({ radius = Infinity, abortStale = false, roles = ['forward', 'backward', 'detail', 'detail'] } = {}) {
  let now = 0;
  let wake;
  const time = {
    now: () => now,
    wake(callback, delay) {
      const scheduled = { callback, at: now + delay };
      wake = scheduled;
      return () => { if (wake === scheduled) wake = undefined; };
    },
  };
  const slots = roles.map((role, id) => ({ role, id, available: true }));
  const requests = [];
  const running = new Map();
  const cache = new Set();
  const limits = { scan: true };
  const changes = [];
  let detailChecks = 0;
  const scheduler = new ProgressiveRasterScheduler({
    slots: () => slots,
    render(id, task, signal) {
      assert.equal(running.has(id), false, `slot ${id} already occupied`);
      requests.push({ id, task, at: now, signal });
      return new Promise((resolve, reject) => running.set(id, { task, resolve, reject }));
    },
    has: ({ key, kind }) => {
      if (kind === 'detail') detailChecks += 1;
      return cache.has(key);
    },
    canPrefetch: () => limits.scan,
    cache: ({ key }) => { cache.add(key); return true; },
    changed: (task, accepted) => changes.push({ key: task.key, accepted }),
    failed() {},
    prefetchRadius: radius, abortStale,
  }, time);
  return {
    scheduler, slots, requests, cache, limits, changes,
    get detailChecks() { return detailChecks; },
    advance(ms) {
      const until = now + ms;
      while (wake && wake.at <= until) {
        now = wake.at;
        const { callback } = wake;
        wake = undefined;
        callback();
      }
      now = until;
    },
    view(activePage, pages = [activePage], detail = pages.map((p) => detailTask(p))) {
      scheduler.invalidate();
      scheduler.update({ activePage, visiblePages: pages, pageCount: 18, detailTiles: () => detail });
    },
    async finish(id, error) {
      const operation = running.get(id);
      assert.ok(operation, `slot ${id} has nothing to finish`);
      running.delete(id);
      if (error) operation.reject(error);
      else operation.resolve({ source: {}, width: 512, height: 512, dpi: operation.task.dpi, pageIndex: operation.task.pageIndex });
      await FLUSH();
    },
  };
}

function posted(fixture, kind) {
  return fixture.requests.filter(({ task }) => !kind || task.kind === kind)
    .map(({ id, task, at }) => [id, task.pageIndex + 1, at]);
}

it('starts detail 100ms after opening a document without a page move', async () => {
  const f = setup({ radius: 0 });
  f.scheduler.reset();
  f.scheduler.update({ activePage: 0, visiblePages: [0], pageCount: 18, detailTiles: () => [detailTask(0)] });
  await f.finish(0);
  f.advance(99);
  assert.deepEqual(posted(f, 'detail'), []);
  f.advance(1);
  assert.deepEqual(posted(f, 'detail'), [[2, 1, 100]]);
});

it('prepares neighbors immediately and starts detail 100ms after movement', async () => {
  const f = setup();
  f.view(2);
  assert.deepEqual(posted(f), [[0, 3, 0]]);
  await f.finish(0);
  assert.deepEqual(posted(f, 'preview'), [[0, 3, 0], [0, 4, 0], [1, 2, 0]]);
  f.advance(99);
  assert.deepEqual(posted(f, 'detail'), []);
  f.advance(1);
  assert.deepEqual(posted(f, 'detail'), [[2, 3, 100]]);
});

it('keeps adjacent work while panning and cancels stale requests on a distant jump', async () => {
  const f = setup({abortStale:true});
  f.view(2);
  await f.finish(0);
  f.view(2);
  assert.ok(f.requests.every(r=>!r.signal.aborted));
  await f.finish(0);
  f.view(12);
  assert.ok(f.requests[2].signal.aborted && f.requests[3].signal.aborted);
  assert.deepEqual(posted(f).at(-1), [2,13,0]);
  await f.finish(2);
  await f.finish(0);
  await f.finish(1);
  f.cache.add(previewTask(13).key);
  f.advance(99);
  assert.equal(f.requests.length,5);
  f.advance(1);
  assert.deepEqual(posted(f, 'preview').slice(-2), [[0,12,100],[1,15,100]]);
  assert.ok(f.cache.has(previewTask(3).key));
  assert.ok(!f.cache.has(previewTask(4).key));
});

it('prepares the next spread and changes priorities when reversing at 300ms intervals', async () => {
  const f = setup({abortStale:true});
  f.view(8,[8,9]);
  await f.finish(0);
  await f.finish(1);
  assert.deepEqual(posted(f).slice(-2), [[0,11,0],[1,8,0]]);
  await f.finish(0);
  assert.deepEqual(posted(f).at(-1), [0,12,0]);
  await f.finish(0);
  f.advance(300);
  f.view(10,[10,11]);
  assert.equal(f.scheduler.prefetchRank(12),0);
  assert.equal(f.scheduler.prefetchRank(13),1);
  assert.ok(f.scheduler.prefetchRank(17) > 1);
  f.advance(300);
  f.view(8,[8,9]);
  assert.equal(f.scheduler.prefetchRank(7),0);
  assert.equal(f.scheduler.prefetchRank(6),1);
  assert.ok(f.scheduler.prefetchRank(0)>0);
  assert.deepEqual(posted(f, 'detail'), [[2, 9, 100], [3, 11, 400]]);
  f.advance(100);
  assert.ok(f.scheduler.prefetchRank(0) > 0);
  f.advance(300);
  assert.equal(f.scheduler.prefetchRank(0), -1);
});

it('caps bitmap allocation independently of page layout', () => {
  for (const [widthPts,heightPts] of [[2304,2304],[30000,500],[2000,10000],[1000,1000]]) {
    const {dpi,bytes} = fitPreview({widthPts,heightPts},16*1024**2);
    assert.ok(bytes<=16*1024**2 && dpi<=96 && dpi>0);
    assert.ok(Math.max(widthPts,heightPts)*dpi/72 <= 8192.001);
  }
});

it('uses the second detail slot on a different view and drops the previous result', async () => {
  const f = setup({radius:0});
  f.view(2, [2], [detailTask(2), detailTask(2, 512)]);
  await f.finish(0);
  f.advance(100);
  f.view(7);
  await f.finish(0);
  f.advance(100);
  assert.deepEqual(posted(f, 'detail'), [[2, 3, 100], [3, 8, 200]]);
  await f.finish(2);
  assert.equal(f.cache.has(detailTask(2).key), false);
  assert.deepEqual(f.changes.at(-1), { key: detailTask(2).key, accepted: false });
  assert.equal(posted(f, 'detail').length, 2);
  await f.finish(3);
  assert.ok(f.cache.has(detailTask(7).key));
});

it('checks each completed detail key only a constant number of times', async () => {
  const f = setup({radius:0});
  const tiles = Array.from({ length: 40 }, (_, index) => detailTask(3, 512 * index));
  f.view(2, [2, 3], [detailTask(2), ...tiles]);
  await f.finish(1);
  f.advance(100);
  for (const tile of tiles) {
    assert.equal(f.requests.at(-1).task.key, tile.key);
    await f.finish(2);
  }
  assert.ok(f.detailChecks <= tiles.length * 3);
  assert.equal(f.changes.at(-1).accepted, true);
  await f.finish(0);
  assert.equal(f.requests.at(-1).task.key, detailTask(2).key);
  await f.finish(2);
});

it('adopts a late result when the same document and tile are visible again', async () => {
  const f = setup({radius:0});
  f.view(2);
  await f.finish(0);
  f.advance(100);
  f.view(7);
  await f.finish(0);
  f.view(2);
  await f.finish(2);
  f.advance(100);
  assert.ok(f.cache.has(detailTask(2).key));
  assert.deepEqual(posted(f, 'detail'), [[2, 3, 100]]);
});

it('borrows a free preview slot when both detail slots are still busy', async () => {
  const f = setup({radius:0});
  for (const page of [2, 7, 9]) {
    f.view(page);
    await f.finish(0);
    f.advance(100);
  }
  assert.deepEqual(posted(f, 'detail'), [[2, 3, 100], [3, 8, 200], [0, 10, 300]]);
  await f.finish(2);
  assert.equal(posted(f,'detail').length, 3);
  await f.finish(3);
  assert.equal(f.cache.has(detailTask(7).key), false);
  await f.finish(0);
  assert.equal(f.cache.has(detailTask(9).key), true);
});

it('refreshes readiness, retries after a worker failure and permits detail after a page preview failure', async () => {
  const f = setup({radius:0});
  for (const slot of f.slots.slice(1)) slot.available = false;
  f.view(2, [2, 3]);
  assert.deepEqual(posted(f), [[0, 3, 0]]);
  f.slots[1].available = true;
  f.scheduler.pump();
  assert.deepEqual(posted(f), [[0, 3, 0], [1, 4, 0]]);
  f.slots.shift();
  await f.finish(0, new Error('worker crashed'));
  assert.equal(f.scheduler.previewFailed(2), false);
  await f.finish(1);
  assert.deepEqual(posted(f).at(-1), [1, 3, 0]);
  await f.finish(1, new Error('cannot render preview'));
  assert.equal(f.scheduler.previewFailed(2), true);
  f.slots[1].available = true;
  f.advance(100);
  assert.deepEqual(posted(f, 'detail'), [[2, 3, 100]]);
});

it('keeps physical slot occupancy through a document reset and ignores old rasters', async () => {
  const f = setup({ radius:0, roles: ['shared'] });
  f.view(2);
  f.scheduler.reset();
  f.view(2);
  assert.equal(f.requests.length, 1);
  await f.finish(0);
  assert.equal(f.cache.has(previewTask(2).key), false);
  assert.deepEqual(posted(f), [[0, 3, 0], [0, 3, 0]]);
  await f.finish(0);
  assert.ok(f.cache.has(previewTask(2).key));
  f.scheduler.reset();
  f.advance(1000);
  assert.equal(f.requests.length, 2);
});

it('measures a remote radius from both visible edges and respects available bytes', async () => {
  const f = setup({ radius: 2, roles: ['shared', 'shared', 'shared'] });
  f.limits.scan = false;
  f.view(7, [7, 8]);
  assert.deepEqual(posted(f), [[0, 8, 0], [1, 9, 0]]);
  await f.finish(0);
  await f.finish(1);
  assert.equal(posted(f, 'preview').length, 2);
  f.limits.scan = true;
  f.scheduler.pump();
  assert.deepEqual(posted(f, 'preview').slice(-2), [[0, 10, 0], [1, 7, 0]]);
  await f.finish(0);
  await f.finish(1);
  await f.finish(0);
  await f.finish(1);
  assert.deepEqual(posted(f, 'preview').map(([, page]) => page), [8, 9, 10, 7, 11, 6]);
});

it('keeps rendering ahead across six 80ms turns and resumes detail after settling', async () => {
  const f = setup({ roles:['shared','shared','shared','shared'], abortStale:true });
  for (let page=4; page<10; page++) {
    f.view(page);
    for (const request of f.requests.slice()) {
      if (request.finished) continue;
      request.finished = true;
      await f.finish(request.id);
    }
    assert.ok(f.requests.some(r => r.task.pageIndex === page+1 && r.task.kind === 'preview'));
    f.advance(80);
  }
  f.advance(19);
  assert.deepEqual(posted(f, 'detail'), []);
  f.advance(1);
  assert.equal(posted(f, 'detail').length, 1);
  assert.deepEqual(posted(f, 'detail')[0].slice(1), [10, 500]);
});

it('runs a forward preview alongside the missing visible page on a spare worker', async () => {
  const f = setup({abortStale:true});
  f.limits.scan=false;
  f.view(3);
  await f.finish(0);
  f.limits.scan=true;
  f.view(4);
  assert.deepEqual(posted(f).slice(-2),[[0,5,0],[1,6,0]]);
  f.view(5);
  assert.equal(f.requests[2].signal.aborted,false);
  assert.equal(f.requests.filter(r=>r.task.pageIndex===5).length,1);
});
