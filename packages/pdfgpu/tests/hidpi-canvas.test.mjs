import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backingSize, PageRenderer } from '../dist/render/renderer.js';

function createWebGpu(log) {
  const makeTexture = (descriptor) => {
    log.textureSizes.push(descriptor.size);
    return { createView: () => ({ kind: 'view' }), destroy: () => {} };
  };
  const device = {
    createTexture: makeTexture,
    createSampler: () => ({}),
    createShaderModule: () => ({}),
    createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroup: () => ({}),
    createBuffer: () => ({ destroy: () => {} }),
    createCommandEncoder: () => ({
      beginRenderPass: (descriptor) => {
        log.loadOps.push(descriptor.colorAttachments[0].loadOp);
        return {
          setPipeline() {},
          setBindGroup() {},
          setVertexBuffer() {},
          setScissorRect: (...rect) => { log.scissors.push(rect); },
          draw() {},
          end() {},
        };
      },
      copyTextureToTexture: (_source, _target, size) => { log.copies.push(size); },
      finish: () => ({}),
    }),
    queue: {
      writeBuffer() {},
      copyExternalImageToTexture() {},
      submit() { log.submits += 1; },
    },
    destroy() {},
  };
  return {
    requestAdapter: async () => ({ requestDevice: async () => device }),
    getPreferredCanvasFormat: () => 'rgba8unorm',
  };
}

function webgpuCanvas() {
  const context = {
    configure() {},
    getCurrentTexture: () => ({ createView: () => ({ kind: 'swapchain' }) }),
  };
  return {
    width: 0,
    height: 0,
    style: {},
    getContext: (kind) => (kind === 'webgpu' ? context : null),
  };
}

test('webgpu frames use device pixels for retained textures, scissors and copies', async () => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const previousInfo = console.info;
  const log = { textureSizes: [], copies: [], scissors: [], loadOps: [], submits: 0 };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { gpu: createWebGpu(log) },
  });
  console.info = () => {};
  const renderer = new PageRenderer();
  try {
    const canvas = webgpuCanvas();
    assert.equal(await renderer.init(canvas), 'webgpu');

    const previewTile = { source: { id: 'preview' }, left: 0, top: 0, width: 100, height: 50 };
    const detailTile = { source: { id: 'detail' }, left: 0, top: 0, width: 100, height: 50, detail: true };
    renderer.render(canvas, { width: 100, height: 50, pixelRatio: 2, tiles: [previewTile] });
    renderer.render(canvas, {
      width: 100,
      height: 50,
      pixelRatio: 2,
      tiles: [previewTile],
      appendDetail: true,
    });
    renderer.render(canvas, {
      width: 100,
      height: 50,
      pixelRatio: 2,
      tiles: [previewTile, detailTile],
      appendDetail: true,
    });

    assert.deepEqual(log.textureSizes, [[1, 1, 1], [200, 100], [1, 1, 1]]);
    assert.deepEqual(log.copies, [[200, 100], [200, 100]]);
    assert.ok(log.loadOps.includes('load'), 'detail append should reuse the retained texture');

    const rotation = {
      clip: { left: 10, top: 5, width: 20, height: 10 },
      centerX: 20,
      centerY: 10,
      cos: 1,
      sin: 0,
      radians: 0,
    };
    renderer.render(canvas, {
      width: 100,
      height: 50,
      pixelRatio: 2,
      tiles: [{ ...previewTile, source: { id: 'rotated' }, rotation }],
    });
    assert.deepEqual(log.scissors.at(-1), [20, 10, 40, 20]);
  } finally {
    renderer.dispose();
    console.info = previousInfo;
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else delete globalThis.navigator;
  }
});

test('backing size stays within the default WebGPU texture limit', () => {
  assert.deepEqual(backingSize({ width: 4096, height: 600, pixelRatio: 2 }), { ratio: 2, width: 8192, height: 1200 });
  const wide = backingSize({ width: 4200, height: 600, pixelRatio: 2 });
  assert.equal(wide.width, 8192);
  assert.equal(wide.height, Math.round(600 * 8192 / 4200));
  assert.equal(backingSize({ width: 600, height: 9000 }).height, 8192);
  // The controller sizes the canvas and the renderer sizes the copy from the same input.
  assert.deepEqual(backingSize({ width: 4200, height: 600, pixelRatio: wide.ratio }), wide);
});

test('2d fallback scales the backing canvas and tile drawing by pixelRatio', () => {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const transforms = [];
  const draws = [];
  const fillRects = [];
  const composedContext = {
    setTransform: (...args) => { transforms.push(args); },
    clearRect() {},
    fillRect: (...args) => { fillRects.push(args); },
    drawImage: (...args) => { draws.push(args); },
    save() {},
    restore() {},
    beginPath() {},
    rect() {},
    clip() {},
    translate() {},
    rotate() {},
  };
  const created = [];
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          getContext: (kind) => (kind === '2d' ? composedContext : null),
        };
        created.push(canvas);
        return canvas;
      },
    },
  });
  const targetDraws = [];
  const targetContext = {
    globalCompositeOperation: 'source-over',
    drawImage: (...args) => { targetDraws.push(args); },
  };
  const targetCanvas = {
    width: 0,
    height: 0,
    getContext: (kind) => (kind === '2d' ? targetContext : null),
  };
  try {
    const renderer = new PageRenderer();
    renderer.render(targetCanvas, {
      width: 100,
      height: 50,
      pixelRatio: 2,
      tiles: [{ source: {}, left: 0, top: 0, width: 100, height: 50 }],
    });

    assert.equal(created[0].width, 200);
    assert.equal(created[0].height, 100);
    assert.equal(targetCanvas.width, 200);
    assert.equal(targetCanvas.height, 100);
    assert.deepEqual(transforms, [[1, 0, 0, 1, 0, 0], [2, 0, 0, 2, 0, 0]]);
    assert.deepEqual(fillRects, [[0, 0, 200, 100]]);
    assert.equal(draws.length, 1);
    assert.equal(targetDraws.length, 1);
    assert.equal(targetDraws[0][1], 0);
    assert.equal(targetDraws[0][2], 0);
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
  }
});
