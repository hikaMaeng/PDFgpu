import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPdfGpuViewer } from '../dist/index.js';

function mockViewport(options = {}) {
  const original = new Map();
  const override = (name, value) => {
    original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  };
  const frames = new Map();
  const children = [];
  const canvases = [];
  const resizeCallbacks = new Set();
  let frameId = 0;
  let submissions = 0;
  const device = {
    createSampler: () => ({}),
    createShaderModule: () => ({}),
    createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroup: () => ({}),
    createBuffer: () => ({ destroy() {} }),
    createTexture: () => ({ createView: () => ({}), destroy() {} }),
    createCommandEncoder: () => ({
      beginRenderPass: () => ({ setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, draw() {}, end() {} }),
      finish: () => ({}),
    }),
    queue: { writeBuffer() {}, copyExternalImageToTexture() {}, submit() { submissions += 1; } },
    destroy() {},
  };
  const gpuContext = { configure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) };
  const createElement = (tag) => {
    const element = Object.assign(new EventTarget(), {
      style: {}, dataset: {},
      ...(tag === 'canvas' && { getContext: () => gpuContext }),
      setAttribute() {},
      appendChild(child) { child.parentElement = this; children.push(child); },
      remove() { this.parentElement = null; },
    });
    if (tag === 'canvas') canvases.push(element);
    return element;
  };
  const viewport = Object.assign(createElement('div'), { clientWidth: 2000, clientHeight: 500, scrollTop: 0, scrollLeft: 0 });
  override('navigator', { gpu: { requestAdapter: async () => ({ requestDevice: async () => device }), getPreferredCanvasFormat: () => 'rgba8unorm' } });
  override('document', { createElement });
  if (options.devicePixelRatio !== undefined) {
    override('window', {
      devicePixelRatio: options.devicePixelRatio,
      addEventListener() {},
      removeEventListener() {},
      matchMedia: options.matchMedia,
    });
  }
  override('ResizeObserver', class {
    constructor(callback) { this.callback = callback; }
    observe() { resizeCallbacks.add(this.callback); }
    disconnect() { resizeCallbacks.delete(this.callback); }
  });
  override('requestAnimationFrame', (callback) => { frames.set(++frameId, callback); return frameId; });
  override('cancelAnimationFrame', (id) => frames.delete(id));
  return {
    viewport,
    canvases,
    get submissions() { return submissions; },
    frame(now = performance.now()) {
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback(now);
    },
    resize(width, height) {
      viewport.clientWidth = width;
      viewport.clientHeight = height;
      for (const callback of resizeCallbacks) callback();
    },
    restore() {
      for (const [name, descriptor] of original) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    },
  };
}

test('merges raster completions and resize callbacks into a single composite per frame', async () => {
  const env = mockViewport();
  const pending = new Map();
  const provider = {
    kind: 'webapi', queueDepth: 2,
    async open() {
      return { pageCount: 2, pages: [0, 1].map((index) => ({ index, widthPts: 600, heightPts: 800, rotation: 0 })) };
    },
    renderPreview({ pageIndex, dpi }) {
      return new Promise((resolve) => {
        pending.set(pageIndex, () => resolve({ source: {}, width: 800, height: 1067, dpi, pageIndex, kind: 'preview' }));
      });
    },
    renderTile: () => new Promise(() => {}),
    dispose() {},
  };
  let controller;
  try {
    controller = await createPdfGpuViewer({ container: env.viewport, provider, viewMode: 'spread', spreadPairing: 'paired' });
    await controller.load('fixture.pdf');
    env.frame();
    assert.equal(env.submissions, 1);
    assert.deepEqual([...pending.keys()], [0, 1]);

    pending.get(0)();
    pending.get(1)();
    await new Promise(setImmediate);
    assert.equal(env.submissions, 1);
    env.frame(performance.now() + 10_000);
    assert.equal(env.submissions, 2);

    let geometryChanges = 0;
    const unsubscribe = controller.subscribeViewport(() => { geometryChanges += 1; });
    assert.equal(geometryChanges, 1);
    env.frame(performance.now() + 10_000);
    const stableState = controller.getState();
    const initial = controller.getPageTransform(0);

    env.viewport.scrollTop = 20;
    env.viewport.dispatchEvent(new Event('scroll'));
    env.viewport.dispatchEvent(new Event('scroll'));
    env.frame();
    assert.equal(env.submissions, 3);
    assert.equal(controller.getState(), stableState);
    assert.equal(geometryChanges, 2);
    assert.equal(controller.getPageTransform(0).f, initial.f - 20);

    env.resize(2100, 500);
    env.resize(2200, 500);
    env.frame();
    assert.equal(env.submissions, 4);
    assert.equal(geometryChanges, 3);
    assert.equal(controller.getPageTransform(0).e, initial.e + 100);

    env.resize(2200, 500);
    env.viewport.dispatchEvent(new Event('scroll'));
    env.frame();
    assert.equal(env.submissions, 4);
    assert.equal(geometryChanges, 3);
    unsubscribe();
  } finally {
    controller?.dispose();
    env.restore();
  }
});

test('opens the requested page and reports a frame only after its preview was submitted', async () => {
  const env = mockViewport();
  const previewRequests = [];
  let finishPreview;
  const provider = {
    kind: 'webapi',
    async open() {
      return { pageCount: 3, pages: [0, 1, 2].map(index => ({ index, widthPts: 600, heightPts: 800, rotation: 0 })) };
    },
    renderPreview({ pageIndex, dpi }) {
      previewRequests.push(pageIndex);
      return new Promise(resolve => {
        if (pageIndex === 2) finishPreview = () => resolve({ source: {}, width: 800, height: 1067, dpi, pageIndex, kind: 'preview' });
      });
    },
    renderTile: () => new Promise(() => {}),
    dispose() {},
  };
  const frames = [];
  let controller;
  try {
    controller = await createPdfGpuViewer({ container: env.viewport, provider, scrollMode: 'page' });
    controller.subscribePresentedFrame(frame => frames.push(frame));
    await controller.load('fixture.pdf', { initialPage: 3 });
    assert.equal(controller.getState().activePage, 3);
    env.frame();
    assert.equal(previewRequests[0], 2);
    assert.equal(frames.length, 0);
    assert.ok(finishPreview);
    finishPreview();
    await new Promise(setImmediate);
    env.frame();
    assert.equal(frames.at(-1).activePage, 3);
    assert.deepEqual(frames.at(-1).paintedPageIndices, [2]);
  } finally {
    controller?.dispose();
    env.restore();
  }
});

test('sizes the canvas backing store with devicePixelRatio while keeping CSS layout pixels', async () => {
  const env = mockViewport({ devicePixelRatio: 2 });
  const provider = {
    kind: 'webapi',
    async open() {
      return { pageCount: 1, pages: [{ index: 0, widthPts: 600, heightPts: 800, rotation: 0 }] };
    },
    renderPreview({ pageIndex, dpi }) {
      return Promise.resolve({ source: {}, width: 800, height: 1067, dpi, pageIndex, kind: 'preview' });
    },
    renderTile: () => new Promise(() => {}),
    dispose() {},
  };
  let controller;
  try {
    controller = await createPdfGpuViewer({ container: env.viewport, provider });
    await controller.load('fixture.pdf');
    await new Promise(setImmediate);
    env.frame();
    const canvas = env.canvases[0];
    assert.equal(canvas.style.width, '2000px');
    assert.equal(canvas.style.height, '500px');
    assert.equal(canvas.width, 4000);
    assert.equal(canvas.height, 1000);
  } finally {
    controller?.dispose();
    env.restore();
  }
});

test('follows a devicePixelRatio change that fires no resize event', async () => {
  const queries = [];
  const matchMedia = (query) => {
    const entry = Object.assign(new EventTarget(), { query, listeners: 0 });
    const add = entry.addEventListener.bind(entry);
    const remove = entry.removeEventListener.bind(entry);
    entry.addEventListener = (...args) => { entry.listeners += 1; add(...args); };
    entry.removeEventListener = (...args) => { entry.listeners -= 1; remove(...args); };
    queries.push(entry);
    return entry;
  };
  const env = mockViewport({ devicePixelRatio: 1, matchMedia });
  const provider = {
    kind: 'webapi',
    async open() {
      return { pageCount: 1, pages: [{ index: 0, widthPts: 600, heightPts: 800, rotation: 0 }] };
    },
    renderPreview: ({ pageIndex, dpi }) => Promise.resolve({ source: {}, width: 800, height: 1067, dpi, pageIndex, kind: 'preview' }),
    renderTile: () => new Promise(() => {}),
    dispose() {},
  };
  let controller;
  try {
    controller = await createPdfGpuViewer({ container: env.viewport, provider });
    await controller.load('fixture.pdf');
    await new Promise(setImmediate);
    env.frame();
    assert.equal(env.canvases[0].width, 2000);
    for (const ratio of [2, 1.5]) {
      window.devicePixelRatio = ratio;
      queries.at(-1).dispatchEvent(new Event('change'));
      env.frame();
      assert.equal(env.canvases[0].width, 2000 * ratio);
    }
    assert.deepEqual(queries.map(({ query }) => query), ['(resolution: 1dppx)', '(resolution: 2dppx)', '(resolution: 1.5dppx)']);
    assert.deepEqual(queries.map(({ listeners }) => listeners), [0, 0, 1]);
    controller.dispose();
    assert.equal(queries.at(-1).listeners, 0);
  } finally {
    controller?.dispose();
    env.restore();
  }
});
